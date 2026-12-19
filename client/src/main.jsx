import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App.jsx'
import { ErrorBoundary } from './ErrorBoundary.jsx'
import { ToastProvider } from './components/Toaster.jsx'
import { initOpenLens } from './openlens.js'

initOpenLens()

// After a deploy, a tab opened on the previous version asks for lazy chunks
// (KanbanApp, Landing...) whose hashed names no longer exist: reload to get the
// new index.html. At most once a minute, so a real outage cannot loop.
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'kanban-preload-reload-at'
  const last = Number(sessionStorage.getItem(KEY) || 0)
  if (Date.now() - last < 60_000) return
  sessionStorage.setItem(KEY, String(Date.now()))
  event.preventDefault()
  window.location.reload()
})

// Offline app shell (client/public/sw.js). Production builds only: in dev it
// would serve stale modules over Vite's hot reload.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service worker:', e))
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ErrorBoundary>
  </StrictMode>
)
