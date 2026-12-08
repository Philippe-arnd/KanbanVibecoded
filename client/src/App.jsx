import React, { Suspense, lazy } from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'

// Landing is only for `/`: its own chunk, so `/app` does not download it.
const Landing = lazy(() => import('./Landing').then((m) => ({ default: m.Landing })))
import KanbanApp from './KanbanApp' // Ton ancienne App (Auth + Kanban)

export function App() {
  return (
    <Router>
      <Suspense fallback={null}>
        <Routes>
          {/* Route racine : Affiche la Landing Page */}
          <Route path="/" element={<Landing />} />

          {/* Route App : Affiche le Kanban (et gère l'auth) */}
          <Route path="/app" element={<KanbanApp />} />
        </Routes>
      </Suspense>
    </Router>
  )
}
