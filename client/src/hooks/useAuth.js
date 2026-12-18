import { useEffect } from 'react'
import { authClient } from '../lib/auth-client'
import { lensIdentify, lensReset } from '../openlens.js'

export function useAuth() {
  const { data: session, isPending } = authClient.useSession()
  const sessionUser = session?.user
  useEffect(() => {
    if (sessionUser) {
      lensIdentify(sessionUser)
    } else if (!isPending) {
      lensReset()
    }
  }, [sessionUser, isPending])

  const logout = async () => {
    await authClient.signOut()
    lensReset()
  }

  return {
    session,
    loading: isPending,
    logout,
  }
}
