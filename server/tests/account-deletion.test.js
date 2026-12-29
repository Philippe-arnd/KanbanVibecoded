import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { PASSWORD, startInstance } from './helpers/instance.js'

describe('deleting an account', () => {
  let instance, leaving, staying, token

  /** Rows of each table holding this value in any text column: nothing is taken for granted. */
  async function tracesOf(value) {
    const { rows: columns } = await instance.pg.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND data_type = 'text'`
    )
    const found = {}
    for (const { table_name: table, column_name: column } of columns) {
      const { rows } = await instance.pg.query(
        `SELECT count(*)::int AS n FROM "${table}" WHERE "${column}" = $1`,
        [value]
      )
      if (rows[0].n > 0) found[table] = rows[0].n
    }
    return found
  }
  const fill = async (user) => {
    const add = (title) => user.agent.post('/api/v1/tasks').send({ title }).expect(201)
    await add('kept')
    const { body } = await add('deleted')
    await user.agent
      .delete('/api/v1/tasks')
      .send({ ids: [body.id] })
      .expect(200)
    const made = await user.agent
      .post('/api/v1/tokens')
      .send({ name: 't', access: 'write', expiresInDays: null })
    await request(instance.app)
      .post('/api/auth/request-password-reset')
      .send({ email: user.email })
      .expect(200)
    return made.body.token
  }

  beforeAll(async () => {
    instance = await startInstance()
    leaving = await instance.signUp()
    staying = await instance.signUp()
    token = await fill(leaving)
    await fill(staying)
  }, 30_000)
  afterAll(() => instance.stop())

  it('knows every table that references the user in the database', async () => {
    const { userOwned } = await import('../account-deletion.js')
    const { getTableName } = await import('drizzle-orm')
    const { rows } = await instance.pg.query(
      `SELECT DISTINCT conrelid::regclass::text AS name FROM pg_constraint
       WHERE contype = 'f' AND confrelid = '"user"'::regclass`
    )
    expect(userOwned.map(({ table }) => getTableName(table)).sort()).toEqual(
      rows.map((r) => r.name).sort()
    )
    // The columns named user_id without a declared reference would be missed
    const { rows: columns } = await instance.pg.query(
      `SELECT DISTINCT table_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name IN ('user_id', 'reference_id')`
    )
    expect(columns.map((r) => r.name).sort()).toEqual(rows.map((r) => r.name).sort())
  })

  it('needs the password, and a person: never a token', async () => {
    const del = (body) => leaving.agent.post('/api/auth/delete-user').send(body)
    expect((await del({})).status).toBe(400)
    expect((await del({ password: 'wrong password' })).status).toBe(400)
    expect((await del({ token: 'x' })).status).toBe(400)
    const byToken = await request(instance.app)
      .post('/api/auth/delete-user')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: PASSWORD })
    expect(byToken.status).toBe(401)
    expect(await tracesOf(leaving.id)).toMatchObject({ user: 1, tasks: 2 })
  })

  it('leaves nothing behind, and nobody else is touched', async () => {
    const before = await tracesOf(staying.id)
    expect(Object.keys(await tracesOf(leaving.id)).sort()).toEqual(
      ['account', 'activity', 'apikey', 'session', 'tasks', 'user', 'verification'].sort()
    )
    // The session cookie as another device still holds it, cached for 5 minutes
    const cookies = (
      await request(instance.app)
        .post('/api/auth/sign-in/email')
        .send({ email: leaving.email, password: PASSWORD })
    ).headers['set-cookie'].map((c) => c.split(';')[0])

    await leaving.agent.post('/api/auth/delete-user').send({ password: PASSWORD }).expect(200)
    expect(await tracesOf(leaving.id)).toEqual({})
    expect(await tracesOf(leaving.email)).toEqual({})
    expect(await tracesOf(staying.id)).toEqual(before)

    const late = (path, body) =>
      request(instance.app).post(path).set('Cookie', cookies.join('; ')).send(body)
    expect((await late('/api/v1/tasks', { title: 'late' })).status).toBe(401)
    const lateToken = await late('/api/v1/tokens', { name: 'x', access: 'read', expiresInDays: 1 })
    expect(lateToken.status).toBe(401)
    expect((await late('/api/tasks', { title: 'late', position: 1 })).status).not.toBe(200)
    const used = await request(instance.app)
      .get('/api/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
    expect(used.status).toBe(401)
    expect(await tracesOf(leaving.id)).toEqual({})
  })

  it('lets the same email sign up again, with an empty board', async () => {
    const back = await instance.signUp(leaving.email)
    expect(back.id).not.toBe(leaving.id)
    expect((await back.agent.get('/api/v1/tasks')).body.items).toEqual([])
  })
})
