import express from 'express'
import cors from 'cors'
import path from 'path'
import { fileURLToPath } from 'url'
import { toNodeHandler } from 'better-auth/node'
import { auth } from './auth.js'
import { getSession } from './session.js'
import { v1 } from './v1/index.js'
import { v1Errors } from './v1/errors.js'
import { mcp } from './mcp.js'
import { schedulePurge } from './maintenance.js'
import { withRLS, closeDb, pingDb } from './db/index.js'
import { tasks } from './db/schema.js'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { encryptTaskFields, decryptTask } from './crypto.js'
import { pickTaskFields, parseTaskId, parseIdList, parsePositions } from './validation.js'
import {
  DRAIN_MS,
  FLUSH_MS,
  INFLIGHT_WAIT_MS,
  isDraining,
  startDraining,
  trackInflight,
  waitForIdle,
} from './lifecycle.js'
import {
  lensRequests,
  lensErrors,
  lensCapture,
  lensShutdown,
  uploadSourcemaps,
} from './openlens.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
// One proxy hop (the HTTPS reverse proxy) sits in front: req.ip is the address it saw,
// not a client-supplied X-Forwarded-For entry.
app.set('trust proxy', 1)
app.disable('x-powered-by')
// While draining (SIGTERM), close each connection after its response so no
// idle keep-alive socket from the proxy is cut under a request at close time.
app.use(trackInflight)
app.use((req, res, next) => {
  if (isDraining()) res.set('Connection', 'close')
  next()
})
const port = process.env.SERVER_PORT || process.env.PORT || 3000
const isProduction = process.env.NODE_ENV === 'production'

// OpenLens route stats and runtime health: first, so every request counts
app.use(lensRequests())

// Security headers. The CSP allows the app's own origin and, when configured,
// the OpenLens server (c.js, /r.js, /s.js and the capture endpoints, per
// OpenLens's docs/agents/wire.md). 'unsafe-inline' styles: Auth.jsx and
// UpdatePassword.jsx render <style> elements.
const lensOrigin = (() => {
  try {
    const h = process.env.OPENLENS_HOST || process.env.VITE_OPENLENS_HOST
    return h ? new URL(h).origin : ''
  } catch {
    return ''
  }
})()
const csp = [
  "default-src 'self'",
  `script-src 'self' ${lensOrigin}`.trim(),
  `connect-src 'self' ${lensOrigin}`.trim(),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', csp)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  next()
})

// The browser app is served from the same origin as the API, so CORS is only
// needed for the Vite dev server. Unknown origins get no CORS headers (the
// browser then blocks the response): a credentialed API must not echo any origin.
const devOrigins = isProduction ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173']
const isAllowedOrigin = (origin) =>
  !origin ||
  devOrigins.includes(origin) ||
  origin === process.env.BETTER_AUTH_URL ||
  origin === process.env.BETTER_AUTH_BASE_URL
// Other people's front-ends call /api/v1 with a token, from anywhere.
// Without "Allow-Credentials", browsers never let such a page use the cookies.
app.use('/api/v1', (req, res, next) => {
  if (isAllowedOrigin(req.get('origin'))) return next()
  res.set('Access-Control-Allow-Origin', '*')
  res.set('Access-Control-Expose-Headers', 'Retry-After, WWW-Authenticate')
  if (req.method !== 'OPTIONS') return next()
  res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE')
  res.set(
    'Access-Control-Allow-Headers',
    req.get('access-control-request-headers') || 'Authorization, Content-Type'
  )
  res.set('Access-Control-Max-Age', '86400')
  res.status(204).end()
})
app.use(
  cors({
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Client',
      'traceparent',
      'tracestate',
      'baggage',
      'x-openlens-session',
    ],
  })
)

// API request log (the health probe and static files are left out: OpenLens
// has their stats, and they drowned the logs).
app.use('/api', (req, res, next) => {
  if (req.path !== '/health')
    console.log(`${new Date().toISOString()} - ${req.method} /api${req.path}`)
  next()
})

// The versioned API has its own body parsers (an import is larger than a task):
// it must come before the global one.
app.use('/api/v1', v1)
app.all('/mcp', ...mcp(isAllowedOrigin), v1Errors)

// Above the largest task validation.js accepts (a 4000-character title and
// 200 subtasks of up to 4000 characters, JSON-escaped).
app.use(express.json({ limit: '4mb' }))

// Docker's HEALTHCHECK and rolling updates both wait on this: it checks
// the database through the app's own connection, so a new container with a
// wrong DATABASE_URL never takes over from a working one. Unit tests have no
// database, so the ping is skipped under NODE_ENV=test.
app.get('/api/health', async (req, res) => {
  if (process.env.NODE_ENV !== 'test') {
    try {
      await pingDb()
    } catch (e) {
      console.error('[health] database unreachable:', e.message)
      return res.status(503).json({ status: 'error', database: 'unreachable' })
    }
  }
  res.json({ status: 'ok' })
})

// Auth routes, and the public documents that tell an MCP client how to connect
app.all([/^\/api\/auth\/.*/, /^\/\.well-known\/oauth-.*/], toNodeHandler(auth))

// Validates :id before any database work (a non-numeric id used to reach
// Postgres and come back as a 500).
const taskId = (req, res, next) => {
  const id = parseTaskId(req.params.id)
  if (id === null) return res.status(400).json({ error: 'Invalid task id' })
  req.taskId = id
  next()
}

// Rows as the API returns them: titles decrypted (server/crypto.js). A row
// that does not decrypt is shown as unreadable rather than failing the board.
const readable = (rows, req) =>
  rows.map((row) => {
    try {
      return decryptTask(row, req.user.id)
    } catch (e) {
      console.error(`Task ${row.id} does not decrypt`, e.message)
      lensCapture(e, req)
      // unreadable: the client never saves its title or subtasks, which would
      // overwrite the stored ciphertext (recoverable with the right key).
      return { ...row, title: '(unreadable task)', subtasks: [], unreadable: true }
    }
  })

// Unversioned tasks API: only for web bundles loaded before the app moved to
// /api/v1 (server/v1/operations.js). Nothing new goes here. Deleting means the
// trash here too.
app.get('/api/tasks', getSession, async (req, res) => {
  try {
    const userTasks = await withRLS(req.user.id, (tx) =>
      tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.userId, req.user.id), isNull(tasks.deletedAt)))
        .orderBy(asc(tasks.position))
    )
    res.json(readable(userTasks, req))
  } catch (e) {
    console.error('Get tasks error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to fetch tasks' })
  }
})

app.post('/api/tasks', getSession, async (req, res) => {
  const { data, error } = pickTaskFields(req.body, { required: ['title', 'position'] })
  if (error) return res.status(400).json({ error })
  try {
    const result = await withRLS(req.user.id, (tx) =>
      tx
        .insert(tasks)
        .values({ ...encryptTaskFields(data, req.user.id), userId: req.user.id })
        .returning()
    )
    res.json(readable(result, req))
  } catch (e) {
    console.error('Create task error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to create task' })
  }
})

// Several positions in one transaction: a column renumbered after its
// positions got too close (repeated inserts at the top halve them).
// Declared before /api/tasks/:id, which would take "positions" for an id.
app.put('/api/tasks/positions', getSession, async (req, res) => {
  const { moves, error } = parsePositions(req.body)
  if (error) return res.status(400).json({ error })
  try {
    const updated = await withRLS(req.user.id, async (tx) => {
      let count = 0
      for (const { id, ...data } of moves) {
        const rows = await tx
          .update(tasks)
          .set(data)
          .where(and(eq(tasks.userId, req.user.id), isNull(tasks.deletedAt), eq(tasks.id, id)))
          .returning({ id: tasks.id })
        count += rows.length
      }
      return count
    })
    res.json({ updated })
  } catch (e) {
    console.error('Update positions error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to update positions' })
  }
})

// Several tasks in one statement ("Clean" on a column, or deletions whose undo
// delay ran out together). RLS keeps it to the user's own tasks.
app.delete('/api/tasks', getSession, async (req, res) => {
  const { ids, error } = parseIdList(req.body)
  if (error) return res.status(400).json({ error })
  try {
    const rows = await withRLS(req.user.id, (tx) =>
      tx
        .update(tasks)
        .set({ deletedAt: new Date() })
        .where(and(eq(tasks.userId, req.user.id), isNull(tasks.deletedAt), inArray(tasks.id, ids)))
        .returning({ id: tasks.id })
    )
    res.json({ deleted: rows.length })
  } catch (e) {
    console.error('Delete tasks error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to delete tasks' })
  }
})

app.put('/api/tasks/:id', getSession, taskId, async (req, res) => {
  // Only the writable fields: id, userId (ownership) and createdAt are ignored.
  const { data, error } = pickTaskFields(req.body)
  if (error) return res.status(400).json({ error })
  if (Object.keys(data).length === 0) return res.status(400).json({ error: 'Nothing to update' })
  try {
    const result = await withRLS(req.user.id, (tx) =>
      // Owner filter and RLS: two independent guards on the user's own tasks
      tx
        .update(tasks)
        .set(encryptTaskFields(data, req.user.id))
        .where(
          and(eq(tasks.userId, req.user.id), isNull(tasks.deletedAt), eq(tasks.id, req.taskId))
        )
        .returning()
    )

    if (!result.length) {
      return res.status(403).json({ error: 'Forbidden or Not Found' })
    }
    res.json(readable(result, req))
  } catch (e) {
    console.error('Update task error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to update task' })
  }
})

app.delete('/api/tasks/:id', getSession, taskId, async (req, res) => {
  try {
    const result = await withRLS(req.user.id, (tx) =>
      // Owner filter and RLS: two independent guards on the user's own tasks
      tx
        .update(tasks)
        .set({ deletedAt: new Date() })
        .where(
          and(eq(tasks.userId, req.user.id), isNull(tasks.deletedAt), eq(tasks.id, req.taskId))
        )
        .returning({ id: tasks.id })
    )

    if (!result.length) {
      return res.status(403).json({ error: 'Forbidden or Not Found' })
    }
    res.json({ success: true })
  } catch (e) {
    console.error('Delete task error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to delete task' })
  }
})

// Serve static files from the React app.
// Vite puts a content hash in every file name under /assets: cache them for a year,
// so a returning visitor downloads nothing and sends no revalidation request.
const distDir = path.join(__dirname, '../client/dist')
app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y' }))
// Everything else (index.html, manifest, icons) keeps its name across releases: always revalidate.
app.use(
  express.static(distDir, {
    setHeaders: (res, file) => {
      res.setHeader('Cache-Control', 'no-cache')
      // Read by other people's tools, from anywhere: accents need the charset.
      if (file.endsWith('llms.txt')) res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    },
  })
)

// The client routes (client/src/App.jsx): '/' is served by express.static above,
// '/app', '/login', '/connect', '/reset-password' and '/privacy' get React's index.html. Keep this list in step with App.jsx.
app.get(
  [
    '/',
    '/app',
    '/app/',
    '/login',
    '/login/',
    '/connect',
    '/connect/',
    '/reset-password',
    '/reset-password/',
    '/privacy',
    '/privacy/',
  ],
  (req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(path.join(distDir, 'index.html'))
  }
)

// Anything else is a 404: an unknown API route, a missing build file (index.html
// under a JS name would break the page) or a scanner probing /.env, /wp-login.php…
// Answering those with index.html made them look like page loads in OpenLens's
// route stats (GET /*, 2/3 of the traffic).
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' })
})

// OpenLens: errors a route did not catch (after every route)
app.use(lensErrors())

if (process.env.NODE_ENV !== 'test') {
  const server = app.listen(port, process.env.SERVER_HOST || '0.0.0.0', () => {
    console.log(`Server running on port ${port}`)
    // In the background: the daily clean-up, and the browser bundle's source maps (Dockerfile → ./sourcemaps).
    schedulePurge()
    void uploadSourcemaps(path.join(__dirname, '../sourcemaps'))
  })

  // Node's default keep-alive (5 s) is shorter than a proxy's idle timeout (90 s for Traefik):
  // the proxy would reuse a socket Node just closed and answer 502.
  server.keepAliveTimeout = 95_000
  server.headersTimeout = 96_000

  // Graceful shutdown: the platform sends SIGTERM on each redeploy. Keep serving
  // while the proxy still routes here (server/lifecycle.js), wait for the requests
  // in flight, flush OpenLens and exit. The listener stays open until the
  // process exits: closing it earlier refuses requests the proxy still sends.
  // Ctrl-C (SIGINT, local dev) skips the drain; a second signal exits at once.
  let stopping = false
  const shutdown = (signal) => {
    if (stopping) {
      console.log(`${signal} received again, exiting now`)
      process.exit(1)
    }
    stopping = true
    const drain = signal === 'SIGTERM' ? DRAIN_MS : 0
    console.log(`${signal} received, draining ${drain} ms then shutting down`)
    startDraining()
    setTimeout(async () => {
      server.closeIdleConnections?.()
      await waitForIdle(INFLIGHT_WAIT_MS)
      // OpenLens's last stats window and the pools, bounded
      const timeout = new Promise((resolve) => setTimeout(resolve, FLUSH_MS).unref())
      await Promise.race([Promise.allSettled([lensShutdown(), closeDb()]), timeout])
      process.exit(0)
    }, drain)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

export { app }
