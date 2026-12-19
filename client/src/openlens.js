// OpenLens product analytics (https://openlens.philapps.com): which features
// are used, by whom, and what makes users come back. Wired per OpenLens's
// docs/agents/wire.md.
// Config is baked in at build time (see Dockerfile): VITE_OPENLENS_HOST and
// VITE_OPENLENS_KEY (a public, write-only capture key). Without them this is a
// no-op (dev, tests, forks).
// Privacy: the whole app is under data-openlens-mask (index.html), because
// Kanban renders DECRYPTED tasks: replays show no text, clicks send no text.
// Input values are never captured by the SDK.
/* global __APP_RELEASE__ */
const env = import.meta.env
const host = (env.VITE_OPENLENS_HOST || '').replace(/\/$/, '')
const key = env.VITE_OPENLENS_KEY
let pending = []

// OpenLens 0.15 tells whether a failed API call ever reached the server
// (D-157): the server SDK keeps a filter of the W3C trace ids it received, and
// the browser SDK reports a failed request with the trace id of its
// `traceparent`. The SDK reads that header but never writes it, and this app
// has no OpenTelemetry, so this wrapper gives each API call a fresh one.
// Installed right after the SDK's init, so it runs before the SDK's own fetch
// wrapper, which then sees the header. No-op when OpenLens is not configured.
function randomHex(bytes) {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

function addTraceparent(origins) {
  const f = window.fetch
  if (!f || !window.crypto?.getRandomValues) return
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (origins.includes(new URL(url, window.location.href).origin)) {
        const h = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined)
        )
        if (!h.has('traceparent')) {
          h.set('traceparent', `00-${randomHex(16)}-${randomHex(8)}-01`)
          init = { ...init, headers: h }
        }
      }
    } catch {
      // leave the request as the app wrote it
    }
    return f.call(this, input, init)
  }
}

export function initOpenLens() {
  if (!host || !key || document.getElementById('openlens-sdk')) return
  const s = document.createElement('script')
  s.id = 'openlens-sdk'
  s.src = `${host}/c.js`
  s.async = true
  // No data-key: c.js then waits for this init, so the traceparent wrapper
  // below goes on top of the SDK's own fetch wrapper.
  s.onload = () => {
    window.openlens.init({ host, key, release: __APP_RELEASE__ })
    addTraceparent([window.location.origin])
    const calls = pending
    pending = []
    calls.forEach((f) => f(window.openlens))
  }
  document.head.appendChild(s)
}

function withLens(f) {
  if (!host || !key) return
  if (window.openlens) f(window.openlens)
  else pending.push(f)
}

// Kanban has no user roles: every account is a plain user, so the role is a
// constant. If roles are ever added, send the real field here and map it in
// openlens.features.yaml.
export const lensIdentify = (user) =>
  user && withLens((o) => o.identify(user.id, { role: 'user', created_at: user.createdAt }))
export const lensReset = () => withLens((o) => o.reset())
export const lensTrack = (event, props) => withLens((o) => o.track(event, props))
