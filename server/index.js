import express from 'express'
import cors from 'cors'
import path from 'path'
import { fileURLToPath } from 'url'
import { toNodeHandler } from 'better-auth/node'
import { auth } from './auth.js'
import { withRLS } from './db/index.js'
import { tasks } from './db/schema.js'
import { eq } from 'drizzle-orm'
import { lensRequests, lensErrors, lensCapture, uploadSourcemaps } from './openlens.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
app.set('trust proxy', true)
const port = process.env.SERVER_PORT || 3000

// OpenLens route stats and runtime health: first, so every request counts
app.use(lensRequests())

app.use(
  cors({
    origin: function (origin, callback) {
      const allowedOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173']
      if (process.env.BETTER_AUTH_URL) {
        allowedOrigins.push(process.env.BETTER_AUTH_URL)
      }
      if (process.env.BETTER_AUTH_BASE_URL) {
        allowedOrigins.push(process.env.BETTER_AUTH_BASE_URL)
      }

      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true)
      } else {
        // In production, you might want to be more restrictive or allow all for debugging
        callback(null, true)
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Cookie',
      'traceparent',
      'tracestate',
      'baggage',
      'x-openlens-session',
    ],
  })
)

app.use(express.json())

// Request logger
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`)
  next()
})

// Healthcheck for Coolify
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' })
})

// Auth routes
app.all(/^\/api\/auth\/.*/, toNodeHandler(auth))

// Middleware to check session
const getSession = async (req, res, next) => {
  try {
    const session = await auth.api.getSession({
      headers: req.headers,
    })
    if (!session) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    req.user = session.user
    next()
  } catch (e) {
    console.error('Session check error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Internal Server Error' })
  }
}

// Tasks API
app.get('/api/tasks', getSession, async (req, res) => {
  try {
    const userTasks = await withRLS(req.user.id, async (tx) => {
      return await tx.select().from(tasks).where(eq(tasks.userId, req.user.id))
    })
    // Sort by position? Client does it but good to have consistent order
    userTasks.sort((a, b) => a.position - b.position)
    res.json(userTasks)
  } catch (e) {
    console.error('Get tasks error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to fetch tasks' })
  }
})

app.post('/api/tasks', getSession, async (req, res) => {
  try {
    const newTask = { ...req.body, userId: req.user.id }
    const result = await withRLS(req.user.id, async (tx) => {
      return await tx.insert(tasks).values(newTask).returning()
    })
    res.json(result)
  } catch (e) {
    console.error('Create task error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to create task' })
  }
})

app.put('/api/tasks/:id', getSession, async (req, res) => {
  try {
    const { id } = req.params
    // Remove userId from body to prevent ownership transfer via update
    const { userId: _userId, ...updateData } = req.body

    const result = await withRLS(req.user.id, async (tx) => {
      // RLS will automatically restrict this update to tasks owned by req.user.id
      return await tx.update(tasks).set(updateData).where(eq(tasks.id, id)).returning()
    })

    if (!result.length) {
      return res.status(403).json({ error: 'Forbidden or Not Found' })
    }
    res.json(result)
  } catch (e) {
    console.error('Update task error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Failed to update task' })
  }
})

app.delete('/api/tasks/:id', getSession, async (req, res) => {
  try {
    const { id } = req.params
    const result = await withRLS(req.user.id, async (tx) => {
      // RLS will automatically restrict this delete to tasks owned by req.user.id
      return await tx.delete(tasks).where(eq(tasks.id, id)).returning()
    })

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
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  })
)

// The client routes (client/src/App.jsx): '/' is served by express.static above,
// '/app', '/login' and '/reset-password' get React's index.html. Keep this list in step with App.jsx.
app.get(['/', '/app', '/app/', '/login', '/login/', '/reset-password', '/reset-password/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache')
  res.sendFile(path.join(distDir, 'index.html'))
})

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
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on port ${port}`)
    // In the background: the browser bundle's source maps (Dockerfile → ./sourcemaps).
    void uploadSourcemaps(path.join(__dirname, '../sourcemaps'))
  })
}

export { app }
