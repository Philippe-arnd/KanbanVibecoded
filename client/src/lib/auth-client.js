import { createAuthClient } from 'better-auth/react'
import { oauthProviderClient } from '@better-auth/oauth-provider/client'

export const authClient = createAuthClient({
  baseURL: window.location.origin,
  // Signing in on the way to "Connect an application" then goes on to /connect
  plugins: [oauthProviderClient()],
})
