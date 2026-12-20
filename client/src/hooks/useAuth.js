import { useEffect } from 'react'
import { authClient } from '../lib/auth-client'
import { lensIdentify, lensReset } from '../openlens.js'

// Set while a session exists, so `/` can tell a returning user before
// get-session answers (it only hides the landing; it grants nothing).
const SIGNED_IN_KEY = 'kanban-signed-in'

export function wasSignedIn() {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === '1'
  } catch {
    return false
  }
}

function rememberSignedIn(signedIn) {
  try {
    if (signedIn) localStorage.setItem(SIGNED_IN_KEY, '1')
    else localStorage.removeItem(SIGNED_IN_KEY)
  } catch {
    // Storage unavailable (private mode): the landing just shows as before.
  }
}

export function useAuth() {
  const { data: session, isPending } = authClient.useSession()
  const sessionUser = session?.user
  useEffect(() => {
    if (sessionUser) {
      rememberSignedIn(true)
      lensIdentify(sessionUser)
    } else if (!isPending) {
      rememberSignedIn(false)
      lensReset()
    }
  }, [sessionUser, isPending])

  const logout = async () => {
    await authClient.signOut()
    rememberSignedIn(false)
    lensReset()
  }

  return {
    session,
    loading: isPending,
    logout,
  }
}
