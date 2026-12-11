import { randomUUID } from 'node:crypto'
import DefaultLogger from '@byu-oit/logger'
import type { Logger } from 'pino'
import type { HttpLogger, Options } from 'pino-http'
import PinoHttp from 'pino-http'

declare module 'express-serve-static-core' {
  interface Request {
    log: Logger
  }
}

export function LoggerMiddleware(options?: Options): HttpLogger {
  return PinoHttp({
    logger: DefaultLogger(),
    genReqId: (req) => {
      return req.headers['x-amzn-trace-id'] ?? randomUUID() // use the amazon trace id as the request id
    },
    customLogLevel: (_req, res) => {
      if (res.statusCode == null) return 'info'
      if (res.statusCode >= 400 && res.statusCode < 500) return 'warn'
      else if (res.statusCode >= 500) return 'error'
      else return 'info'
    },
    ...options
  })
}
