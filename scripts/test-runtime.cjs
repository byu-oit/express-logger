const assert = require('node:assert/strict')
const http = require('node:http')
const { LoggerMiddleware } = require('../dist/express-logger.js')

async function main() {
  const middleware = LoggerMiddleware({ autoLogging: false })
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          id: req.id,
          hasLogger: typeof req.log.info === 'function'
        })
      )
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  function request(headers = {}) {
    return new Promise((resolve, reject) => {
      const req = http.get(
        { hostname: '127.0.0.1', port: server.address().port, headers },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('error', reject)
          res.on('end', () => {
            try {
              assert.equal(res.statusCode, 200)
              resolve(JSON.parse(body))
            } catch (error) {
              reject(error)
            }
          })
        }
      )
      req.on('error', reject)
    })
  }

  try {
    const first = await request()
    const second = await request()
    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    assert.match(first.id, uuidV4)
    assert.match(second.id, uuidV4)
    assert.notEqual(first.id, second.id)
    assert.equal(first.hasLogger, true)
    const traceId = 'Root=1-67891233-abcdef012345678912345678'
    const traced = await request({ 'x-amzn-trace-id': traceId })
    assert.equal(traced.id, traceId)
    assert.equal(traced.hasLogger, true)
    console.log(
      `Compiled middleware runtime check passed on ${process.version}`
    )
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
