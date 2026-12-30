import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import request from 'supertest'
import { startInstance } from './helpers/instance.js'

describe('personal access tokens', () => {
  let instance, user
  beforeAll(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    instance = await startInstance()
    user = await instance.signUp()
  }, 60_000)
  afterAll(async () => {
    await instance?.stop()
    vi.unstubAllEnvs()
  })

  const create = async (access, owner = user, name = `my ${access} token`) => {
    const res = await owner.agent.post('/api/v1/tokens').send({ name, access, expiresInDays: 30 })
    expect(res.status).toBe(201)
    return res.body
  }
  const call = (token, method, path) =>
    request(instance.app)[method](path).set('Authorization', `Bearer ${token}`)

  it('is shown once, listed without its value, and stored hashed', async () => {
    const created = await create('write')
    expect(created.token).toMatch(/^kbn_\w{20,}/)
    const listed = await user.agent.get('/api/v1/tokens')
    expect(listed.body.items[0]).toMatchObject({
      id: created.id,
      access: 'write',
      lastUsedAt: null,
    })
    expect(listed.text).not.toContain(created.token)
    const { rows } = await instance.pg.query('SELECT key FROM apikey WHERE id = $1', [created.id])
    expect(rows[0].key).not.toContain(created.token.slice(4))
  })

  it('works for its owner’s tasks only', async () => {
    const other = await instance.signUp()
    const theirs = await other.agent.post('/api/v1/tasks').send({ title: 'not yours' })
    const { token } = await create('write')
    const mine = await call(token, 'post', '/api/v1/tasks').send({ title: 'mine' })
    expect(mine.status).toBe(201)
    const list = await call(token, 'get', '/api/v1/tasks')
    expect(list.body.items.map((t) => t.title)).toEqual(['mine'])
    for (const [method, path, body] of [
      ['get', `/api/v1/tasks/${theirs.body.id}`],
      ['patch', `/api/v1/tasks/${theirs.body.id}`, { title: 'taken' }],
      ['post', `/api/v1/tasks/${theirs.body.id}/move`, { columnId: 'later' }],
    ]) {
      expect((await call(token, method, path).send(body)).status, path).toBe(404)
    }
    const gone = await call(token, 'delete', '/api/v1/tasks').send({ ids: [theirs.body.id] })
    expect(gone.body.deleted).toEqual([])
  })

  it('a read token cannot write', async () => {
    const { token } = await create('read')
    const id = (await user.agent.post('/api/v1/tasks').send({ title: 'x' })).body.id
    expect((await call(token, 'get', '/api/v1/export')).status).toBe(200)
    for (const [method, path] of [
      ['post', '/api/v1/tasks'],
      ['patch', `/api/v1/tasks/${id}`],
      ['post', `/api/v1/tasks/${id}/move`],
      ['delete', '/api/v1/tasks'],
      ['post', '/api/v1/tasks/batch'],
      ['post', '/api/v1/tasks/clear-completed'],
      ['post', '/api/v1/trash/restore'],
      ['post', '/api/v1/import'],
    ]) {
      const res = await call(token, method, path).send({})
      expect(res.status, path).toBe(403)
      expect(res.body.error.code).toBe('read_only_token')
    }
  })

  it('never acts as a session: no tokens, no account, no old routes', async () => {
    const { token, id } = await create('write')
    for (const [method, path] of [
      ['get', '/api/v1/tokens'],
      ['post', '/api/v1/tokens'],
      ['delete', `/api/v1/tokens/${id}`],
    ]) {
      const res = await call(token, method, path).send({})
      expect(res.status, path).toBe(403)
      expect(res.body.error.code).toBe('session_required')
    }
    expect((await call(token, 'get', '/api/tasks')).status).toBe(401)
    for (const header of ['Authorization', 'x-api-key']) {
      const value = header === 'Authorization' ? `Bearer ${token}` : token
      const res = await request(instance.app).get('/api/auth/get-session').set(header, value)
      expect(res.body).toBeNull()
    }
    const plugin = await user.agent.get('/api/auth/api-key/list')
    expect(plugin.status).toBe(404)
  })

  it('refuses a revoked, expired or unknown token, even next to a session', async () => {
    const revoked = await create('read')
    expect((await user.agent.delete(`/api/v1/tokens/${revoked.id}`)).body).toEqual({ ok: true })
    const expired = await create('read')
    await instance.pg.query(`UPDATE apikey SET expires_at = '2020-01-01' WHERE id = $1`, [
      expired.id,
    ])
    for (const token of [revoked.token, expired.token, 'kbn_nope']) {
      const res = await call(token, 'get', '/api/v1/tasks')
      expect(res.status).toBe(401)
      expect(res.body.error.code).toBe('unauthorized')
      const both = await user.agent.get('/api/v1/tasks').set('Authorization', `Bearer ${token}`)
      expect(both.status).toBe(401)
    }
  })

  it('cannot revoke someone else’s token', async () => {
    const other = await instance.signUp()
    const theirs = await create('read', other)
    expect((await user.agent.delete(`/api/v1/tokens/${theirs.id}`)).status).toBe(404)
    expect((await call(theirs.token, 'get', '/api/v1/tasks')).status).toBe(200)
  })

  it('is limited in requests per minute', async () => {
    const { token, id } = await create('read')
    await call(token, 'get', '/api/v1/meta')
    await instance.pg.query('UPDATE apikey SET request_count = 300 WHERE id = $1', [id])
    const res = await call(token, 'get', '/api/v1/meta')
    expect(res.status).toBe(429)
    expect(res.headers['retry-after']).toBe('60')
  })

  it('is usable from any website, without ever allowing its cookies', async () => {
    const origin = 'https://my-front.example'
    const preflight = await request(instance.app)
      .options('/api/v1/tasks')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type')
    expect(preflight.status).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('*')
    expect(preflight.headers['access-control-allow-headers']).toBe('authorization,content-type')
    const { token } = await create('read')
    for (const res of [
      preflight,
      await call(token, 'get', '/api/v1/tasks').set('Origin', origin),
      await user.agent.get('/api/v1/tasks').set('Origin', origin),
    ]) {
      expect(res.headers['access-control-allow-credentials']).toBeUndefined()
    }
    const old = await request(instance.app).get('/api/tasks').set('Origin', origin)
    expect(old.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('refuses the session of the app to a page of another site', async () => {
    const title = 'written from elsewhere'
    for (const path of ['/api/v1/tasks', '/api/tasks']) {
      const send = (origin) =>
        user.agent
          .post(path)
          .set('Origin', origin)
          .send({ title, columnId: 'today', type: 'pro', position: 1 })
      expect((await send('https://evil.example')).status).toBe(403)
      expect((await send('null')).status).toBe(403)
      expect((await send('http://localhost:3000')).status).toBeLessThan(300)
    }
    const { body } = await user.agent.get('/api/v1/tasks')
    expect(body.items.filter((t) => t.title === title)).toHaveLength(2)
  })
})
