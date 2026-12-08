import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { promisify } from 'node:util'
import DefaultLogger from '@byu-oit/logger'
import type { Express, Request, Response } from 'express'
import express from 'express'
import { agent as mockRequest } from 'supertest'
import { LoggerMiddleware } from '../src/express-logger'

const originalNodeEnv = process.env.NODE_ENV
const originalStdOutWriter = process.stdout.write
const jan1st = new Date(2021, 0, 1)
const dateNowStub = () => jan1st.getTime()
const realDateNow = Date.now.bind(global.Date)
let logged: string = ''
let logWritten: Promise<void>
let notifyLogWritten: () => void

function resetCapturedLog(): void {
  logged = ''
  logWritten = new Promise((resolve) => {
    notifyLogWritten = resolve
  })
}
const timeout = 20

// express app
let app: Express

function captureStdoutLogs() {
  return (buffer: string): boolean => {
    if (!buffer.toString().startsWith('{'))
      return originalStdOutWriter.call(process.stdout, buffer)
    logged = `${logged}${buffer}`
    if (logged.endsWith('\n')) notifyLogWritten()
    return true
  }
}

function setupExpressApp(): void {
  app = express()
  const logger = DefaultLogger()
  app.use(
    LoggerMiddleware({
      logger
    })
  )
  app.get('/foo', (req: Request, res: Response) => {
    assert.equal(typeof req.log.info, 'function')
    res.send('foo')
  })
  app.get('/error', (_req: Request, res: Response) => {
    res.sendStatus(500)
  })
  app.post('/bar', (_req: Request, res: Response) => {
    setTimeout(() => {
      res.send('bar')
    }, timeout)
  })
}

beforeEach(() => {
  resetCapturedLog()
  global.Date.now = dateNowStub
})

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
  process.stdout.write = originalStdOutWriter
  global.Date.now = realDateNow
})

describe('express-logger middleware', {
  concurrency: false,
  timeout: 5000
}, () => {
  describe('In production env', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production'
      process.stdout.write = captureStdoutLogs()
      setupExpressApp()
    })

    test('GET to /foo should use json format', async () => {
      await mockRequest(app).get('/foo')
      await logWritten

      assert.match(logged, /{.*}/)
    })

    test('GET to /foo log should have required fields', async () => {
      await mockRequest(app).get('/foo')
      await logWritten

      // make sure the fields exist
      const jsonLogEntry = JSON.parse(logged)
      assert.notEqual(jsonLogEntry.responseTime, undefined)
      assert.notEqual(jsonLogEntry.message, undefined)
      assert.notEqual(jsonLogEntry.level, undefined)
      assert.notEqual(jsonLogEntry.time, undefined)
      assert.notEqual(jsonLogEntry.req, undefined)
      assert.notEqual(jsonLogEntry.req.method, undefined)
      assert.notEqual(jsonLogEntry.req.url, undefined)
      assert.notEqual(jsonLogEntry.req.remoteAddress, undefined)
      assert.notEqual(jsonLogEntry.req.id, undefined)
      assert.notEqual(jsonLogEntry.res.statusCode, undefined)

      // make sure the values are what are expected
      assert.equal(jsonLogEntry.level, 'info')
      assert.equal(jsonLogEntry.time, jan1st.getTime())
      assert.equal(jsonLogEntry.req.method, 'GET')
      assert.equal(jsonLogEntry.req.url, '/foo')
      assert.equal(jsonLogEntry.res.statusCode, 200)
    })

    test('404 responses log at warn', async () => {
      await mockRequest(app).get('/missing').expect(404)
      await logWritten

      const jsonLogEntry = JSON.parse(logged)
      assert.equal(jsonLogEntry.res.statusCode, 404)
      assert.equal(jsonLogEntry.level, 'warn')
    })

    test('500 responses log at error', async () => {
      await mockRequest(app).get('/error').expect(500)
      await logWritten

      const jsonLogEntry = JSON.parse(logged)
      assert.equal(jsonLogEntry.res.statusCode, 500)
      assert.equal(jsonLogEntry.level, 'error')
    })

    test('requests without an amazon trace header get distinct UUID v4 IDs', async () => {
      const uuidV4 =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      await mockRequest(app).get('/foo')
      await logWritten
      const firstId = JSON.parse(logged).req.id
      assert.match(firstId, uuidV4)

      resetCapturedLog()
      await mockRequest(app).get('/foo')
      await logWritten
      const secondId = JSON.parse(logged).req.id
      assert.match(secondId, uuidV4)
      assert.notEqual(secondId, firstId)
    })

    test('GET to /foo with amazon trace header should have correct req.id', async () => {
      await mockRequest(app)
        .get('/foo')
        .set('x-amzn-trace-id', 'test-amazon-id')
      await logWritten

      const jsonLogEntry = JSON.parse(logged)
      assert.equal(jsonLogEntry.req.id, 'test-amazon-id')
    })

    test('POST to /bar should have responseTime greater than the test timeout', async () => {
      global.Date.now = realDateNow // so that the responseTime can be calculated instead of using the fake jan1st time for both request start and end times
      await mockRequest(app).post('/bar')
      await logWritten

      const jsonLogEntry = JSON.parse(logged)
      assert.ok(jsonLogEntry.responseTime >= timeout)
    })

    // TODO maybe this test should live in the @byu-oit/logger?
    test('GET to /foo with authorization header should redact it', async () => {
      await mockRequest(app).get('/foo').set('Authorization', 'sensitive token')
      await logWritten

      assert.ok(!logged.includes('sensitive token'))
    })

    // TODO maybe this test should live in the @byu-oit/logger?
    test('GET to /foo with jwt headers should redact them', async () => {
      const sensitiveJwt = 'sensitive jwt'
      await mockRequest(app)
        .get('/foo')
        .set('X-Jwt-Assertion', sensitiveJwt)
        .set('X-Jwt-Assertion-Original', sensitiveJwt)
        .set('Assertion', sensitiveJwt)
      await logWritten

      assert.ok(!logged.includes(sensitiveJwt))
    })
  })

  describe('In local env', () => {
    test('GET to /foo should use pretty printed format', async () => {
      // pino-pretty writes from a worker, so capture the child process's actual output.
      const script = `
        const express = require('express')
        const request = require('supertest')
        const { LoggerMiddleware } = require(process.argv[1])
        const app = express()
        app.use(LoggerMiddleware())
        app.get('/foo', (_req, res) => res.send('foo'))
        request(app).get('/foo').then(() => {}, error => {
          console.error(error)
          process.exitCode = 1
        })
      `
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ['-e', script, require.resolve('../src/express-logger')],
        { env: { ...process.env, NODE_ENV: 'local' }, timeout: 5000 }
      )
      assert.match(stdout, /INFO/)
      assert.match(stdout, /request completed/)
      assert.doesNotMatch(stdout.trim(), /^{.*}$/s)
    })
  })
})
