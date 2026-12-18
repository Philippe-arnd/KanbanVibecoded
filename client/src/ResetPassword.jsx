import React, { lazy } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

const UpdatePassword = lazy(() => import('./UpdatePassword'))

// `/reset-password`: where the link in the reset email lands. better-auth
// checks the token at /api/auth/reset-password/:token, then redirects here
// with `?token=…`, or with `?error=INVALID_TOKEN` when it is unknown or expired.
export function ResetPassword() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const token = params.get('token')

  if (!token) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4 font-sans">
        <div className="bg-[#E0EBDD] p-8 rounded-none shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] w-full max-w-md border-2 border-black text-center">
          <h2 className="text-2xl font-bold text-black mb-2">Link expired</h2>
          <p className="text-black/80 mb-8">
            This password reset link is invalid or has expired. Ask for a new one from the login
            page.
          </p>
          <Link to="/login" className="text-black font-bold underline">
            Back to login
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#586A7A]">
      <UpdatePassword
        token={token}
        title="Create your new password"
        description="Enter your new password below, then log in with it."
        onDone={() => navigate('/login', { replace: true })}
      />
    </div>
  )
}
