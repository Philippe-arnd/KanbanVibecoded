// Kanban service worker: lets the installed app open without a network.
// - Pages (navigations): network first, the cached app shell when offline.
// - /assets/*: cache first (Vite puts a content hash in every name).
// - Icons, manifest: network first, cache as fallback.
// - /api/* and other origins (OpenLens): never touched, never cached.
// Bump VERSION to drop every cache on the next visit.
const VERSION = 'v1'
// Every deploy brings new hashed asset names: keep only the most recent ones.
const MAX_ASSETS = 80
const SHELL = `kanban-shell-${VERSION}`
const ASSETS = `kanban-assets-${VERSION}`
const PRECACHE = ['/index.html', '/manifest.json', '/favicon.svg', '/icon-any.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // Every client route serves the same index.html: keep the freshest copy.
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only an HTML page may become the offline shell (a navigation to
          // /manifest.json or /favicon.svg is OK too, but is not the app).
          if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
            const copy = response.clone()
            caches.open(SHELL).then((cache) => cache.put('/index.html', copy))
          }
          return response
        })
        .catch(() => caches.match('/index.html'))
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(ASSETS).then(async (cache) => {
                await cache.put(request, copy)
                const keys = await cache.keys() // oldest first
                await Promise.all(keys.slice(0, -MAX_ASSETS).map((k) => cache.delete(k)))
              })
            }
            return response
          })
      )
    )
    return
  }

  event.respondWith(fetch(request).catch(() => caches.match(request)))
})
