/**
 * The authorization request behind this page's address, without what the server
 * added to it; null when nobody asked. The server checks it all over again.
 */
export function authorizationUrl(search) {
  const params = new URLSearchParams(search)
  if (!params.has('client_id') || !params.has('sig')) return null
  for (const name of ['sig', 'exp', 'prompt', ...[...params.keys()].filter((k) => /^ba_/.test(k))])
    params.delete(name)
  return `/api/auth/oauth2/authorize?${params}`
}
