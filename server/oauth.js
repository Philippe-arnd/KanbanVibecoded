// Applications connected through OAuth: who is calling /mcp with such a token,
// and what the person sees and revokes in the app. Settings: oauth-config.js.
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { requireMcpAuth } from '@better-auth/mcp'
import { auth } from './auth.js'
import { db } from './db/index.js'
import * as schema from './db/schema.js'
import { READ, WRITE, mcpResource } from './oauth-config.js'
import { ApiError } from './v1/errors.js'

const { oauthAccessToken, oauthClient, oauthClientAssertion, oauthConsent, oauthRefreshToken } =
  schema

const baseURL = process.env.BETTER_AUTH_URL || process.env.BETTER_AUTH_BASE_URL
const resource = mcpResource(baseURL)
export const oauthEnabled = resource !== null

// Verifies signature, issuer, audience, expiry and scope. Hands back the claims,
// or the refusal: a Response whose WWW-Authenticate starts the connection.
const claimsOf = new WeakMap()
const verify =
  resource &&
  requireMcpAuth(
    auth,
    (request, payload) => {
      claimsOf.set(request, payload)
      return new Response(null)
    },
    { resource, requiredScopes: [READ], challengeScopes: [READ, WRITE, 'offline_access'] }
  )

async function check(authorization) {
  const headers = authorization ? { authorization } : {}
  const request = new Request(resource, { method: 'POST', headers })
  const answer = await verify(request)
  return { claims: claimsOf.get(request), challenge: answer.headers.get('www-authenticate') }
}

/** The WWW-Authenticate value telling a client where to connect. */
export async function challenge() {
  return oauthEnabled ? (await check()).challenge : 'Bearer'
}

// Same allowance as a personal token: 300 requests a minute, per connection.
const WINDOW = 60_000
const MAX_REQUESTS = 300
const windows = new Map()
function tooMany(id) {
  const now = Date.now()
  let w = windows.get(id)
  if (!w || now - w.start > WINDOW) {
    if (windows.size > 10_000) windows.clear()
    windows.set(id, (w = { start: now, count: 0 }))
  }
  return ++w.count > MAX_REQUESTS
}

/**
 * For /mcp only. Sets req.user, req.canWrite and req.actor like
 * v1/auth.js does. The person's consent is read each time: a revoked
 * application is refused at once, although its signed token has not expired.
 */
export async function authenticateOAuth(req, res, next) {
  const refuse = (header, message) => {
    res.set('WWW-Authenticate', header ?? 'Bearer')
    throw new ApiError(401, 'unauthorized', message)
  }
  if (!oauthEnabled) refuse('Bearer', 'This token is unknown, revoked or expired.')

  const { claims, challenge: refusal } = await check(req.get('authorization'))
  if (!claims) refuse(refusal, 'This access is unknown or expired: connect again.')

  const [consent] = await db
    .select({ id: oauthConsent.id, scopes: oauthConsent.scopes, name: oauthClient.name })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(and(eq(oauthConsent.userId, claims.sub), eq(oauthConsent.clientId, claims.azp)))
    .limit(1)
  if (!consent) refuse(await challenge(), 'This access was revoked: connect again.')
  if (tooMany(consent.id)) {
    res.set('Retry-After', '60')
    throw new ApiError(429, 'rate_limited', 'Too many requests: wait a minute.')
  }

  // Both must allow it: the token, and what the person allows today
  const granted = String(claims.scope ?? '').split(' ')
  req.user = { id: claims.sub }
  req.canWrite = granted.includes(WRITE) && consent.scopes.includes(WRITE)
  req.actor = { tokenId: consent.id, tokenName: consent.name ?? hostOf(claims.azp) }
  next()
}

const hostOf = (url) => (URL.canParse(url) ? new URL(url).host : url)

export async function listConnections(userId) {
  const rows = await db
    .select({ consent: oauthConsent, name: oauthClient.name })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt))
  return {
    items: rows.map(({ consent, name }) => ({
      id: consent.id,
      name: name ?? hostOf(consent.clientId),
      host: hostOf(consent.clientId),
      access: consent.scopes.includes(WRITE) ? 'write' : 'read',
      createdAt: consent.createdAt.toISOString(),
    })),
  }
}

export async function revokeConnection(userId, id) {
  await db.transaction(async (tx) => {
    const [gone] = await tx
      .delete(oauthConsent)
      .where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.id, id)))
      .returning({ clientId: oauthConsent.clientId })
    if (!gone) throw new ApiError(404, 'not_found', 'No such connection.')
    for (const table of [oauthAccessToken, oauthRefreshToken]) {
      await tx.delete(table).where(and(eq(table.userId, userId), eq(table.clientId, gone.clientId)))
    }
  })
  return { ok: true }
}

/** Expired tokens and used client assertions: the plugin never removes them. */
export async function purgeOAuth() {
  const now = new Date()
  for (const table of [oauthAccessToken, oauthRefreshToken, oauthClientAssertion]) {
    const old = db.select({ id: table.id }).from(table).where(lt(table.expiresAt, now))
    await db.delete(table).where(inArray(table.id, old))
  }
}
