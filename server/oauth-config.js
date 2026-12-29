// OAuth 2.1 for MCP clients: "Connect" in claude.ai instead of pasting a token.
// better-auth is the authorization server; /mcp is the only resource, so a
// token issued here opens nothing else (not /api/v1, not /api/auth).
//
// Clients identify themselves by the URL of a public document (CIMD). There is
// no registration endpoint: it would let anyone write rows in the database.
import { jwt } from 'better-auth/plugins'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'

export const READ = 'tasks:read'
export const WRITE = 'tasks:write'

/**
 * The address tokens are made for, or null when OAuth cannot work here: it
 * needs https, except on the machine itself. Such an instance keeps tokens.
 */
export function mcpResource(baseURL) {
  if (!baseURL || !URL.canParse(baseURL)) return null
  const { protocol, hostname, origin } = new URL(baseURL)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  return protocol === 'https:' || (protocol === 'http:' && local) ? `${origin}/mcp` : null
}

// Managed by /api/v1/connections, or not used at all.
export const OAUTH_DISABLED_PATHS = [
  '/token', // the jwt plugin's own: a session has no use for a signed token
  '/oauth2/create-client',
  '/oauth2/update-client',
  '/oauth2/delete-client',
  '/oauth2/client/rotate-secret',
  '/oauth2/register',
  '/oauth2/get-consent',
  '/oauth2/get-consents',
  '/oauth2/update-consent',
  '/oauth2/delete-consent',
]

export function oauthPlugins(baseURL) {
  const resource = mcpResource(baseURL)
  if (!resource) return []
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: '/login',
      consentPage: '/connect',
      resource,
      scopes: [READ, WRITE, 'offline_access'],
      accessTokenExpiresIn: 60 * 60,
      refreshTokenExpiresIn: 60 * 24 * 60 * 60,
    }),
    // The transport refuses private addresses after DNS resolution, and redirects
    cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
  ]
}
