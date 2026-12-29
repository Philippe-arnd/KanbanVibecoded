// The versioned API, /api/v1. Changes within v1 are additive only: see
// docs/api.md. Its operations are listed in operations.js.
import { readFileSync } from 'node:fs'
import express from 'express'
import { withRLS } from '../db/index.js'
import { lensCapture } from '../openlens.js'
import { allow, authenticate } from './auth.js'
import { ApiError, v1Errors } from './errors.js'
import { operations } from './operations.js'

// ['operations', 0, 'title'] → 'operations[0].title'
const pathOf = (path) =>
  path.reduce(
    (out, key) => (typeof key === 'number' ? `${out}[${key}]` : out ? `${out}.${key}` : key),
    ''
  )

function check(schema, value, where) {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const [issue] = result.error.issues
  throw new ApiError(
    400,
    'invalid_request',
    `${pathOf(issue.path) || where}: ${issue.message}. See /llms.txt.`
  )
}

export function contextOf(req) {
  return {
    userId: req.user.id,
    actor: req.actor,
    onUnreadable(row, e) {
      console.error(`Task ${row.id} does not decrypt`, e.message)
      lensCapture(e, req)
    },
  }
}

const validate = (op) => (req, res, next) => {
  req.valid = {
    params: op.params && check(op.params, req.params, 'address'),
    query: op.query && check(op.query, req.query, 'query'),
    // An import checks its file itself, and names the wrong item.
    body: op.body && !op.bodyLimit && check(op.body, req.body, 'body'),
  }
  next()
}

const respond = (op) => async (req, res) => {
  if (op.raw) return op.raw(req, res)
  const ctx = contextOf(req)
  res.status(op.status ?? 200)
  const answer = await withRLS(ctx.userId, (tx) => op.run({ tx, ctx, res, ...req.valid }))
  // The documented shape is checked under test.
  if (process.env.NODE_ENV === 'test') op.answer.strict().parse(answer)
  res.json(answer)
}

export const v1 = express.Router()

const spec = readFileSync(new URL('../../docs/openapi.json', import.meta.url), 'utf8')
v1.get('/openapi.json', (req, res) => res.type('json').send(spec))

// Answers hold task titles: never kept by a cache.
v1.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
v1.use(authenticate)
for (const op of operations) {
  const steps = [allow(op.access)]
  if (op.body) steps.push(express.json({ limit: op.bodyLimit ?? '4mb' }))
  v1[op.method](op.path.replace(/\{(\w+)\}/g, ':$1'), ...steps, validate(op), respond(op))
}
v1.use(() => {
  throw new ApiError(404, 'not_found', 'No such operation. See /api/v1/openapi.json.')
})
v1.use(v1Errors)
