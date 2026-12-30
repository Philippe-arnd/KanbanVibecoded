import { auth } from '../auth.js'
import { isAllowedOrigin } from '../origins.js'
import { ApiError } from './errors.js'

// What a client says it is ("X-Client: my-app/1.2"), kept in the activity log.
export const clientName = (value) =>
  value
    ?.replace(/[^\w .@/()-]/g, '')
    .trim()
    .slice(0, 64) || null

/**
 * Who is calling: a personal access token if there is an Authorization header,
 * else the browser session. Sets req.user = { id } and req.actor, which goes to
 * the activity log. A bad token never falls back to the session.
 */
export async function authenticate(req, res, next) {
  const header = req.get('authorization')
  if (header === undefined) {
    const session = await auth.api.getSession({ headers: req.headers })
    if (!session) {
      throw new ApiError(401, 'unauthorized', 'Sign in, or send "Authorization: Bearer <token>".')
    }
    // Any page can call this API with a token, only the app with the session. Browsers already
    // block it: this holds even if a header or a cookie setting changes one day.
    if (!isAllowedOrigin(req.get('origin'))) {
      throw new ApiError(
        403,
        'forbidden_origin',
        "Another site must use a token, not the app's session."
      )
    }
    req.user = { id: session.user.id }
    req.canWrite = true
    req.actor = { channel: 'web', client: clientName(req.get('x-client')) }
    return next()
  }

  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1]
  const result = token && (await auth.api.verifyApiKey({ body: { key: token } }))
  if (!result?.valid) {
    if (result?.error?.code === 'RATE_LIMITED') {
      res.set('Retry-After', '60')
      throw new ApiError(429, 'rate_limited', 'Too many requests with this token: wait a minute.')
    }
    res.set('WWW-Authenticate', 'Bearer')
    throw new ApiError(401, 'unauthorized', 'This token is unknown, revoked or expired.')
  }
  const { key } = result
  req.user = { id: key.referenceId }
  req.canWrite = key.permissions?.tasks?.includes('write') === true
  req.actor = {
    channel: 'token',
    tokenId: key.id,
    tokenName: key.name,
    client: clientName(req.get('x-client')),
  }
  next()
}

/** `access` of an operation: read, write, or session (never a token). */
export const allow = (access) => (req, res, next) => {
  if (access === 'session' && req.actor.channel !== 'web') {
    throw new ApiError(403, 'session_required', 'Only a signed-in person can do this, in the app.')
  }
  if (access === 'write' && !req.canWrite) {
    throw new ApiError(
      403,
      'read_only_token',
      'This token can only read. Create one with write access.'
    )
  }
  next()
}
