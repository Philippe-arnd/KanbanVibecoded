// Shutdown state shared by the health check and the SIGTERM handler.
//
// On a rolling update the platform (Coolify for us) stops the old container once the new one is
// healthy, but Traefik keeps routing to the old one until Docker reports it
// dead (plus a ~2 s refresh). A server that stops listening before the process
// exits refuses those requests (502). So on SIGTERM the server keeps serving
// (and listening) for DRAIN_MS, waits for the requests in flight, then exits:
// the listener goes away with the process, when Traefik drops the container.
// /api/health stays 200 meanwhile: Traefik does not read it, and a 503 would
// show as downtime to uptime probes.
let draining = false
let inflight = 0

export const isDraining = () => draining

export function startDraining() {
  draining = true
}

// Counts the requests being served; first middleware of the app.
export function trackInflight(req, res, next) {
  inflight++
  res.once('close', () => inflight--)
  next()
}

export const inflightCount = () => inflight

// Resolves once no request is in flight, or after maxMs.
export function waitForIdle(maxMs, pollMs = 100) {
  const deadline = Date.now() + maxMs
  return new Promise((resolve) => {
    const check = () => {
      if (inflight <= 0 || Date.now() >= deadline) return resolve()
      setTimeout(check, pollMs)
    }
    check()
  })
}

// The container must get 30 s after SIGTERM (Coolify's default, stop_grace_period
// in docker-compose.yml). Drain (≤ 15 s) + in-flight
// wait (8 s) + final flush (2 s) stay under it. A missing or invalid value
// ("10s", "") falls back to the default rather than silently skipping the drain.
const DEFAULT_DRAIN_MS = 10_000
export const MAX_DRAIN_MS = 15_000
export function parseDrainMs(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_DRAIN_MS
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_DRAIN_MS
  return Math.min(n, MAX_DRAIN_MS)
}
export const DRAIN_MS = parseDrainMs(process.env.SHUTDOWN_DRAIN_MS)
export const INFLIGHT_WAIT_MS = 8_000
export const FLUSH_MS = 2_000
