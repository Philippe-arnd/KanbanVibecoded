import React, { Suspense, lazy } from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'

// Landing is only for `/`: its own chunk, so `/app` does not download it.
const Landing = lazy(() => import('./Landing').then((m) => ({ default: m.Landing })))
// The board (dnd-kit) is its own chunk too: `/` and `/login` do not download it.
const loadKanbanApp = () => import('./KanbanApp')
const KanbanApp = lazy(loadKanbanApp)
// Rarely opened: its own chunk.
const Privacy = lazy(() => import('./Privacy').then((m) => ({ default: m.Privacy })))
// Opened by claude.ai and the like, not from the app
const Connect = lazy(() => import('./Connect').then((m) => ({ default: m.Connect })))
import { Login } from './Login'
import { ResetPassword } from './ResetPassword'
import { wasSignedIn } from './hooks/useAuth'

// A returning user opening `/` is about to be sent to /app: fetch the board's
// chunk alongside get-session instead of after it (no blank screen between).
if (window.location.pathname === '/' && wasSignedIn()) loadKanbanApp().catch(() => {})

export function App() {
  return (
    <Router>
      <Suspense fallback={null}>
        <Routes>
          {/* Root route: the landing page */}
          <Route path="/" element={<Landing />} />

          {/* Sign-in forms; a signed-in user is sent on to /app */}
          <Route path="/login" element={<Login />} />

          {/* Where the reset email's link lands, with ?token=… */}
          <Route path="/reset-password" element={<ResetPassword />} />

          {/* "Allow this application?", with the signed request in the address */}
          <Route path="/connect" element={<Connect />} />

          <Route path="/privacy" element={<Privacy />} />

          {/* The board; a visitor without a session is sent to /login */}
          <Route path="/app" element={<KanbanApp />} />
        </Routes>
      </Suspense>
    </Router>
  )
}
