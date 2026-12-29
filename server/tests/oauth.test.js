import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import request from 'supertest'
import { startInstance } from './helpers/instance.js'

// The only network call: the document in which a client describes itself.
const CLIENT = 'https://claude.example/oauth/client.json'
const CALLBACK = 'https://claude.example/callback'
vi.mock('@better-auth/cimd/node', () => ({
  fetchClientMetadataResource: async () =>
    Response.json({
      client_id: CLIENT,
      client_name: 'Claude',
      redirect_uris: [CALLBACK],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
}))

const RESOURCE = 'http://localhost:3000/mcp'
const path = (url) =>
  new URL(url, 'http://localhost:3000').pathname + new URL(url, 'http://localhost:3000').search
const query = (url) => Object.fromEntries(new URL(url, 'http://localhost:3000').searchParams)

describe('OAuth for MCP clients', () => {
  let instance, http, url, app

  beforeAll(async () => {
    instance = await startInstance()
    app = instance.app
    http = app.listen(0, '127.0.0.1')
    await new Promise((resolve) => http.once('listening', resolve))
    url = `http://127.0.0.1:${http.address().port}/mcp`
  }, 30_000)
  afterAll(async () => {
    http.closeAllConnections()
    http.close()
    await instance.stop()
  })

  const authorizeUrl = (verifier, more = {}) =>
    `/api/auth/oauth2/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: CLIENT,
      redirect_uri: CALLBACK,
      scope: 'tasks:read tasks:write offline_access',
      state: 'xyz',
      resource: RESOURCE,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...more,
    })}`
  const token = (body) =>
    request(app)
      .post('/api/auth/oauth2/token')
      .type('form')
      .send({ client_id: CLIENT, resource: RESOURCE, ...body })

  // What the browser and then the application do
  async function connect(user, scope) {
    const verifier = randomBytes(32).toString('base64url')
    const asked = await user.agent.get(authorizeUrl(verifier))
    expect(asked.status).toBe(302)
    let back = asked.headers.location
    if (back.startsWith('/connect') || new URL(back, RESOURCE).pathname === '/connect') {
      const answer = await user.agent
        .post('/api/auth/oauth2/consent')
        .set('Origin', 'http://localhost:3000')
        .send({ accept: true, ...(scope && { scope }), oauth_query: back.split('?')[1] })
      expect(answer.body).toMatchObject({ redirect: true })
      back = answer.body.url
    }
    expect(back.startsWith(CALLBACK)).toBe(true)
    expect(query(back).state).toBe('xyz')
    const answer = await token({
      grant_type: 'authorization_code',
      code: query(back).code,
      code_verifier: verifier,
      redirect_uri: CALLBACK,
    })
    expect(answer.status).toBe(200)
    return answer.body
  }
  const callMcp = (bearer) =>
    request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  async function mcpClient(bearer) {
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
      })
    )
    return client
  }

  it('tells a client without a token where to connect', async () => {
    const refused = await request(app).post('/mcp').send({})
    expect(refused.status).toBe(401)
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(refused.headers['www-authenticate'])[1]
    const { body } = await request(app).get(path(metadataUrl))
    expect(body.resource).toBe(RESOURCE)
    expect(body.scopes_supported).toEqual(['tasks:read', 'tasks:write'])

    const [issuer] = body.authorization_servers
    const server = await request(app).get(
      `/.well-known/oauth-authorization-server${new URL(issuer).pathname}`
    )
    expect(server.body).toMatchObject({
      issuer,
      client_id_metadata_document_supported: true,
      code_challenge_methods_supported: ['S256'],
    })
    expect(server.body.token_endpoint_auth_methods_supported).toContain('none')
    expect(server.body.registration_endpoint).toBeUndefined()
  })

  it('sends a visitor to sign in, and a signed-in person to the consent page', async () => {
    const visitor = await request(app).get(authorizeUrl('v'.repeat(43)))
    expect(path(visitor.headers.location)).toMatch(/^\/login\?/)
    const { agent } = await instance.signUp()
    const asked = await agent.get(authorizeUrl('v'.repeat(43)))
    expect(path(asked.headers.location)).toMatch(/^\/connect\?/)
    const { body } = await agent.get(
      `/api/auth/oauth2/public-client?client_id=${encodeURIComponent(CLIENT)}`
    )
    expect(body.client_name).toBe('Claude')
  })

  it('connects, works on the board, shows up in the app, and is revoked at once', async () => {
    const me = await instance.signUp()
    const tokens = await connect(me)
    const client = await mcpClient(tokens.access_token)
    expect((await client.listTools()).tools.map((t) => t.name)).toContain('create_task')
    const made = await client.callTool({ name: 'create_task', arguments: { title: 'From chat' } })
    expect(made.isError).toBeFalsy()
    await client.close()

    const log = await me.agent.get('/api/v1/activity')
    expect(log.body.items[0]).toMatchObject({ channel: 'mcp', tokenName: 'Claude' })

    const { body } = await me.agent.get('/api/v1/connections')
    expect(body.items).toEqual([
      expect.objectContaining({ name: 'Claude', host: 'claude.example', access: 'write' }),
    ])

    // Another person can neither see nor cut it
    const other = await instance.signUp()
    expect((await other.agent.get('/api/v1/connections')).body.items).toEqual([])
    const stolen = await other.agent.delete(`/api/v1/connections/${body.items[0].id}`)
    expect(stolen.status).toBe(404)
    expect((await callMcp(tokens.access_token)).status).toBe(200)

    const revoked = await me.agent.delete(`/api/v1/connections/${body.items[0].id}`)
    expect(revoked.status).toBe(200)
    const refused = await callMcp(tokens.access_token)
    expect(refused.status).toBe(401)
    expect(refused.headers['www-authenticate']).toContain('resource_metadata')
    const renewed = await token({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
    })
    expect(renewed.status).toBe(400)
  })

  it('gives a read-only connection the read tools only', async () => {
    const me = await instance.signUp()
    const tokens = await connect(me, 'tasks:read offline_access')
    const client = await mcpClient(tokens.access_token)
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).not.toContain('create_task')
    expect(names).toContain('list_tasks')
    await client.close()
    expect((await me.agent.get('/api/v1/connections')).body.items[0].access).toBe('read')
  })

  it('stays connected after the person signs out of the browser', async () => {
    const me = await instance.signUp()
    const tokens = await connect(me)
    await me.agent.post('/api/auth/sign-out').set('Origin', 'http://localhost:3000').send({})
    const renewed = await token({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
    })
    expect(renewed.status).toBe(200)
    expect((await callMcp(renewed.body.access_token)).status).toBe(200)
  })

  it('opens nothing but /mcp', async () => {
    const me = await instance.signUp()
    const { access_token } = await connect(me)
    const bearer = { Authorization: `Bearer ${access_token}` }
    expect((await request(app).get('/api/v1/tasks').set(bearer)).status).toBe(401)
    expect((await request(app).get('/api/v1/connections').set(bearer)).status).toBe(401)
    expect((await request(app).get('/api/auth/get-session').set(bearer)).body).toBeNull()
    expect((await callMcp(`${access_token.slice(0, -6)}AAAAAA`)).status).toBe(401)
    // No way to add a client, nor to turn a session into a signed token
    for (const p of ['/token', '/oauth2/register', '/oauth2/create-client']) {
      const res = await me.agent
        .post(`/api/auth${p}`)
        .set('Origin', 'http://localhost:3000')
        .send({})
      expect([p, res.status]).toEqual([p, 404])
    }
  })

  it('refuses a consent sent from another site, and a wrong code verifier', async () => {
    const me = await instance.signUp()
    const verifier = randomBytes(32).toString('base64url')
    const asked = await me.agent.get(authorizeUrl(verifier))
    const oauth_query = asked.headers.location.split('?')[1]
    const consent = (origin, q) =>
      me.agent
        .post('/api/auth/oauth2/consent')
        .set('Origin', origin)
        .send({ accept: true, oauth_query: q })
    expect((await consent('https://evil.example', oauth_query)).status).toBe(403)
    const forged = oauth_query.replace('claude.example%2Fcallback', 'evil.example%2Fcallback')
    expect(forged).not.toBe(oauth_query)
    expect((await consent('http://localhost:3000', forged)).status).toBe(400)

    const { body } = await consent('http://localhost:3000', oauth_query)
    const stolen = await token({
      grant_type: 'authorization_code',
      code: query(body.url).code,
      code_verifier: 'x'.repeat(43),
      redirect_uri: CALLBACK,
    })
    expect(stolen.status).toBeGreaterThanOrEqual(400)
    expect(stolen.body.access_token).toBeUndefined()
  })

  it('goes away with the account', async () => {
    const me = await instance.signUp()
    const { access_token } = await connect(me)
    const gone = await me.agent
      .post('/api/auth/delete-user')
      .set('Origin', 'http://localhost:3000')
      .send({ password: 'correct horse battery' })
    expect(gone.status).toBe(200)
    expect((await callMcp(access_token)).status).toBe(401)
    const left = await instance.pg.query('SELECT 1 FROM oauth_consent WHERE user_id = $1', [me.id])
    expect(left.rows).toEqual([])
  })
})

describe('OAuth settings', () => {
  it('stays off where it cannot work, instead of stopping the server', async () => {
    const { mcpResource, oauthPlugins } = await import('../oauth-config.js')
    expect(mcpResource('https://kanban.example.org/')).toBe('https://kanban.example.org/mcp')
    expect(mcpResource('http://localhost:3000')).toBe(RESOURCE)
    for (const url of [undefined, 'nonsense', 'http://192.168.1.20:3000']) {
      expect(oauthPlugins(url)).toEqual([])
    }
  })
})
