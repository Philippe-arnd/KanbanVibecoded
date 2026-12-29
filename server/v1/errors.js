import { lensCapture } from '../openlens.js'

/**
 * An error the client can act on: a stable `code` to branch on and a `message`
 * that says how to fix the request. Never put task content in the message.
 */
export class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message)
    this.status = status
    this.code = code
    this.extra = extra
  }
}

const body = (code, message, extra) => ({ error: { code, message, ...extra } })

/** Last middleware of the v1 router. */
export function v1Errors(err, req, res, next) {
  if (res.headersSent) return next(err)
  if (err instanceof ApiError) {
    return res.status(err.status).json(body(err.code, err.message, err.extra))
  }
  if (err.type === 'entity.too.large') {
    const mb = Math.round(err.limit / 1024 / 1024)
    return res.status(413).json(body('too_large', `The request is larger than ${mb} MB.`))
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json(body('invalid_json', 'The request body is not valid JSON.'))
  }
  if (err.type && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json(body('bad_request', 'The request body cannot be read.'))
  }
  // The account was deleted while its session cookie was still cached: the
  // foreign key to "user" refuses the write.
  if ((err.cause?.code ?? err.code) === '23503') {
    return res.status(401).json(body('unauthorized', 'This account no longer exists.'))
  }
  // A failed query's message holds its parameters: only its cause is logged.
  console.error(`v1 ${req.method} ${req.path}:`, err.cause?.message ?? err.message)
  lensCapture(err.cause ?? err, req)
  res.status(500).json(body('internal', 'Something went wrong on our side. Try again.'))
}
