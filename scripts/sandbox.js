// `npm run sandbox`: a complete instance to build and test against, with fake
// data and ready tokens. In memory: everything is gone when it stops. It only
// listens on this machine, needs no settings, and refuses to run in production.
import { randomBytes, randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'

if (process.env.NODE_ENV === 'production') {
  console.error('The sandbox hands out write tokens: it never runs in production.')
  process.exit(1)
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.SANDBOX_PORT) || 3000
const EXAMPLES_PORT = PORT + 1
const HOST = '127.0.0.1'
const EMAIL = 'sandbox@example.com'
const password = randomBytes(6).toString('hex')
const app = `http://localhost:${PORT}`

process.on('uncaughtException', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`Port ${e.port} is already used. Try: SANDBOX_PORT=4000 npm run sandbox`)
  } else console.error(e)
  process.exit(1)
})

const { startMemoryDb } = await import('./memory-db.js')
const memory = await startMemoryDb()

// Set before the server is imported, so nothing of a local .env is used:
// neither a real database, nor a mail server, nor analytics.
Object.assign(process.env, {
  DATABASE_URL: memory.url,
  ADMIN_DATABASE_URL: memory.url,
  SERVER_PORT: String(PORT),
  SERVER_HOST: HOST,
  BETTER_AUTH_URL: app,
  BETTER_AUTH_SECRET: randomBytes(32).toString('base64'), // gitleaks:allow (made at each start)
  TASKS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  SMTP_HOST: '',
  // Only scripts/browser-check.js sets it: a false statistics server on this machine.
  OPENLENS_HOST: process.env.SANDBOX_OPENLENS_HOST || '',
  VITE_OPENLENS_HOST: '',
  OPENLENS_DISABLED: '1',
  SHUTDOWN_DRAIN_MS: '0',
})

const { createAccount } = await import('../server/accounts.js')
const { withRLS } = await import('../server/db/index.js')
const { createTask } = await import('../server/tasks-service.js')
const { createToken } = await import('../server/v1/tokens.js')

const { id: userId } = await createAccount({ email: EMAIL, password, name: 'Sandbox' })
const task = (columnId, title, more = {}) => ({
  id: randomUUID(),
  title,
  columnId,
  type: 'pro',
  completed: false,
  subtasks: [],
  ...more,
})
const steps = (...titles) => titles.map((title, i) => ({ title, completed: i === 0 }))
const FAKE_TASKS = [
  task('today', 'Send the quote to Acme', {
    subtasks: steps('Check the prices', 'Write the mail'),
  }),
  task('today', 'Prepare the demo'),
  task('today', 'Answer the support mails', { completed: true }),
  task('today', 'Call the dentist', { type: 'perso' }),
  task('tomorrow', 'Review the pull request'),
  task('tomorrow', 'Buy bread 🥖', { type: 'perso' }),
  task('week', 'Write the release notes', { subtasks: steps('List the changes', 'Screenshots') }),
  task('week', 'Fix the bike', { type: 'perso' }),
  task('month', 'Renew the domain name'),
  task('month', 'Plan the summer holidays', { type: 'perso' }),
  task('later', 'Learn <b>Rust</b> & "WebAssembly"'), // a title is text, not HTML
  task('later', 'Sort the photos', { type: 'perso' }),
]
await withRLS(userId, async (tx) => {
  const ctx = { userId, actor: { channel: 'web' } }
  for (const input of FAKE_TASKS) await createTask(tx, ctx, input)
})
const writer = await createToken(userId, { name: 'sandbox', access: 'write', expiresInDays: 1 })
const reader = await createToken(userId, { name: 'read only', access: 'read', expiresInDays: 1 })

await import('../server/index.js')

// The examples run on another port: another origin, like a front-end hosted elsewhere.
const examples = express()
examples.get('/today/kanban-api.js', (req, res) =>
  res.sendFile(path.join(root, 'client/src/lib/kanban-api.js'))
)
examples.use(express.static(path.join(root, 'examples')))
examples.listen(EXAMPLES_PORT, HOST)

console.log(`
Sandbox ready. Fake data, in memory: stop it with Ctrl-C and everything is gone.

  App          ${app}/login
  Sign in      ${EMAIL} / ${password}
  API          ${app}/api/v1   (guide: ${app}/llms.txt)
  MCP          ${app}/mcp
  Write token  ${writer.token}
  Read token   ${reader.token}
  Example      http://localhost:${EXAMPLES_PORT}/today/#url=${encodeURIComponent(app)}&token=${writer.token}
`)
