import React, { lazy } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from './hooks/useAuth'
import { authorizationUrl } from './lib/authorization-url'

// Its own chunk, as before: the board does not download the forms.
const Auth = lazy(() => import('./Auth'))

// `/login`: the sign-in, sign-up and forgot-password forms. Their own URL so
// OpenLens tells a visitor on the login form from a user on the board
// (`/app`), which used to render both.
export function Login() {
  const { session, loading } = useAuth()
  if (loading) return null
  if (session) {
    // An application is waiting to be connected: go on with that, not to the board
    const next = authorizationUrl(window.location.search)
    if (next) {
      window.location.replace(next)
      return null
    }
    return <Navigate to="/app" replace />
  }
  return <Auth />
}
