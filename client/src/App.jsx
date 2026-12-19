import React, { Suspense, lazy } from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'

// Landing is only for `/`: its own chunk, so `/app` does not download it.
const Landing = lazy(() => import('./Landing').then((m) => ({ default: m.Landing })))
// The board (dnd-kit, crypto) is its own chunk too: `/` and `/login` do not download it.
const KanbanApp = lazy(() => import('./KanbanApp'))
import { Login } from './Login'
import { ResetPassword } from './ResetPassword'

export function App() {
  return (
    <Router>
      <Suspense fallback={null}>
        <Routes>
          {/* Route racine : Affiche la Landing Page */}
          <Route path="/" element={<Landing />} />

          {/* Sign-in forms; a signed-in user is sent on to /app */}
          <Route path="/login" element={<Login />} />

          {/* Where the reset email's link lands, with ?token=… */}
          <Route path="/reset-password" element={<ResetPassword />} />

          {/* The board; a visitor without a session is sent to /login */}
          <Route path="/app" element={<KanbanApp />} />
        </Routes>
      </Suspense>
    </Router>
  )
}
