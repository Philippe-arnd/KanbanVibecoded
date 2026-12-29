// OpenLens on the server (https://openlens.philapps.com): server errors, route
// stats (per route template and status, never one event per request) and
// runtime health, next to the browser SDK's events (client/src/openlens.js).
//
// Config comes from the runtime environment: OPENLENS_HOST and OPENLENS_KEY,
// else the build-time VITE_OPENLENS_HOST / VITE_OPENLENS_KEY (the same public
// capture key as the browser). Without them, or under tests, this is a no-op.
//
// Privacy: nothing here reads a request body, header or URL. Route stats keep
// the route template (`/api/tasks/:id`); server errors carry no user id. The
// privacy page (client/src/Privacy.jsx) promises it (#242).
import { OpenLens } from '@openlens-obs/node'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const host = (process.env.OPENLENS_HOST || process.env.VITE_OPENLENS_HOST || '').replace(/\/$/, '')
const key = process.env.OPENLENS_KEY || process.env.VITE_OPENLENS_KEY
// Same release name as the browser (client/vite.config.js: 7-character commit).
const release = (process.env.SOURCE_COMMIT || '').slice(0, 7) || undefined

// OPENLENS_DISABLED=1: the short-lived boot scripts (Dockerfile CMD) import the
// database module too, but have nothing to report and exit without a flush.
export const lens =
  host && key && process.env.NODE_ENV !== 'test' && process.env.OPENLENS_DISABLED !== '1'
    ? new OpenLens({
        host,
        key,
        release,
        onError: (e) => console.error('[openlens]', e instanceof Error ? e.message : e),
      })
    : null

const pass = (_req, _res, next) => next()
const passError = (err, _req, _res, next) => next(err)

/** First middleware: route stats, runtime health, request context. */
export const lensRequests = () => (lens ? lens.express() : pass)

// A failed Drizzle query puts its parameters (account id, stored titles) in its
// message: only the database's own error is reported.
const reportable = (err) => (err?.query !== undefined && err.cause ? err.cause : err)

/** Error handler, after the routes: reports the error, then hands it on. */
export const lensErrors = () => {
  if (!lens) return passError
  const report = lens.expressErrors()
  return (err, req, res, next) => report(reportable(err), req, res, () => next(err))
}

/** An error a route catches itself (it answers 500, so lensErrors never sees it). */
export function lensCapture(err, req) {
  if (!lens) return
  lens.captureException(reportable(err), {
    traceId: req.openlens?.traceId,
    route: req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : undefined,
    method: req.method,
  })
}

/**
 * Upload the browser bundle's source maps to OpenLens, once at start, so its
 * errors show the original file and line. The Dockerfile puts the maps in
 * ./sourcemaps (never served) with RELEASE, the release they belong to. Needs
 * OPENLENS_SOURCEMAP_TOKEN (an OpenLens API token, write scope); without it,
 * without maps or without a release (no SOURCE_COMMIT at build), nothing is
 * sent. Never throws: a failed upload only costs readable stacks. Returns
 * how many maps were stored.
 */
export async function uploadSourcemaps(
  dir,
  {
    server = host,
    token = process.env.OPENLENS_SOURCEMAP_TOKEN,
    project = process.env.OPENLENS_PROJECT || 'kanban',
    send = fetch,
  } = {}
) {
  if (!server || !token) return { stored: 0, total: 0 }
  try {
    const release = (await readFile(path.join(dir, 'RELEASE'), 'utf8')).trim()
    const maps = (await readdir(dir)).filter((f) => f.endsWith('.js.map'))
    if (!release || maps.length === 0) return { stored: 0, total: maps.length }
    let stored = 0
    for (const map of maps) {
      const bundle = map.slice(0, -'.map'.length) // index-3f9a.js
      const url = `${server}/api/projects/${project}/sourcemaps/${encodeURIComponent(release)}/${encodeURIComponent(bundle)}`
      const res = await send(url, {
        method: 'PUT',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: await readFile(path.join(dir, map), 'utf8'),
      })
      if (res.ok) stored++
      else console.error(`[openlens] source map ${bundle}: HTTP ${res.status}`)
    }
    console.log(`[openlens] ${stored}/${maps.length} source maps uploaded for release ${release}`)
    return { stored, total: maps.length }
  } catch (e) {
    if (e?.code !== 'ENOENT')
      console.error('[openlens] source maps:', e instanceof Error ? e.message : e)
    return { stored: 0, total: 0 }
  }
}

if (lens) lens.captureUncaught()

/** Sends the open stats window; index.js awaits it before exiting on SIGTERM. */
export async function lensShutdown() {
  if (lens) await lens.shutdown()
}
