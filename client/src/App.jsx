import React, { Suspense, lazy } from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'

// Landing is only for `/`: its own chunk, so `/app` does not download it.
const Landing = lazy(() => import('./Landing').then((m) => ({ default: m.Landing })))
import KanbanApp from './KanbanApp'
import { Login } from './Login'

export function App() {
  return (
    <Router>
      <Suspense fallback={null}>
        <Routes>
          {/* Route racine : Affiche la Landing Page */}
          <Route path="/" element={<Landing />} />

          {/* Sign-in forms; a signed-in user is sent on to /app */}
          <Route path="/login" element={<Login />} />

          {/* The board; a visitor without a session is sent to /login */}
          <Route path="/app" element={<KanbanApp />} />
        </Routes>
      </Suspense>
    </Router>
  )
}
