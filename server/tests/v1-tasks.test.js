import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { startInstance } from './helpers/instance.js'

describe('/api/v1 tasks', () => {
  let instance, agent, user
  beforeAll(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    instance = await startInstance()
  }, 60_000)
  beforeEach(async () => {
    user = await instance.signUp()
    agent = user.agent
  })
  afterAll(async () => {
    await instance?.stop()
    vi.unstubAllEnvs()
  })

  const add = async (title, extra) => {
    const res = await agent.post('/api/v1/tasks').send({ title, ...extra })
    expect(res.status, res.text).toBe(201)
    return res.body
  }
  const titles = async (query = '') =>
    (await agent.get(`/api/v1/tasks${query}`)).body.items.map((t) => t.title)

  describe('create and list', () => {
    it('fills in everything but the title, and adds at the end', async () => {
      const first = await add('one')
      expect(first).toMatchObject({
        columnId: 'today',
        type: 'pro',
        completed: false,
        subtasks: [],
      })
      await add('two')
      expect(await titles()).toEqual(['one', 'two'])
    })

    it('adds once when a create is sent again', async () => {
      const id = randomUUID()
      await add('once', { id })
      const again = await agent.post('/api/v1/tasks').send({ id, title: 'once' })
      expect(again.status).toBe(200)
      expect(again.body.id).toBe(id)
      expect(await titles()).toEqual(['once'])
    })

    it('filters, searches encrypted text, and pages', async () => {
      await add('Call the BANK', { type: 'perso', columnId: 'week' })
      await add('Buy bread', { subtasks: [{ title: 'at the bank street bakery' }] })
      await add('Sleep', { completed: true })
      expect(await titles('?q=bank')).toHaveLength(2)
      expect(await titles('?type=perso&columnId=week')).toEqual(['Call the BANK'])
      expect(await titles('?completed=true')).toEqual(['Sleep'])

      const seen = []
      let cursor
      do {
        const query = new URLSearchParams({ limit: 2, ...(cursor && { cursor }) })
        const { body } = await agent.get(`/api/v1/tasks?${query}`)
        seen.push(...body.items.map((t) => t.title))
        cursor = body.nextCursor
      } while (cursor)
      expect(seen).toEqual(['Call the BANK', 'Buy bread', 'Sleep'])
    })

    it.each([
      [{ title: '   ' }, /^title: must hold at least one visible character/],
      [{ title: 'x', columnId: 'someday' }, /^columnId/],
      [{ title: 'x', userId: 'someone' }, /userId/],
      [{}, /^title/],
    ])('says what is wrong with %j', async (body, message) => {
      const res = await agent.post('/api/v1/tasks').send(body)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('invalid_request')
      expect(res.body.error.message).toMatch(message)
    })
  })

  describe('move', () => {
    it('places before, after, and at the end of a column', async () => {
      const [a, b, c] = [await add('a'), await add('b'), await add('c')]
      const move = (t, body) => agent.post(`/api/v1/tasks/${t.id}/move`).send(body)
      await move(c, { before: a.id })
      expect(await titles()).toEqual(['c', 'a', 'b'])
      await move(c, { after: a.id })
      expect(await titles()).toEqual(['a', 'c', 'b'])
      const later = await add('later', { columnId: 'later' })
      expect((await move(a, { after: later.id })).body.columnId).toBe('later')
      expect(await titles('?columnId=later')).toEqual(['later', 'a'])
      await move(later, {})
      expect(await titles('?columnId=later')).toEqual(['a', 'later'])
      expect((await move(a, { before: b.id, after: c.id })).status).toBe(400)
      expect((await move(a, { columnId: 'later', before: b.id })).status).toBe(400)
      expect((await move(a, { before: a.id })).status).toBe(400)
    })

    it('renumbers the column when there is no room left', async () => {
      const a = await add('a', { position: 1 })
      await add('b', { position: 1 + 1e-7 })
      const c = await add('c')
      await agent.post(`/api/v1/tasks/${c.id}/move`).send({ after: a.id })
      const { items } = (await agent.get('/api/v1/tasks')).body
      expect(items.map((t) => [t.title, t.position])).toEqual([
        ['a', 1000],
        ['c', 2000],
        ['b', 3000],
      ])
    })
  })

  describe('concurrent clients', () => {
    it('refuses a change made on an old version, and gives the current one', async () => {
      const task = await add('v1')
      await new Promise((r) => setTimeout(r, 5))
      const ok = await agent
        .patch(`/api/v1/tasks/${task.id}`)
        .send({ title: 'v2', ifUpdatedAt: task.updatedAt })
      expect(ok.status).toBe(200)
      const late = await agent
        .patch(`/api/v1/tasks/${task.id}`)
        .send({ title: 'mine', ifUpdatedAt: task.updatedAt })
      expect(late.status).toBe(409)
      expect(late.body.error).toMatchObject({ code: 'conflict', current: { title: 'v2' } })
      expect(await titles()).toEqual(['v2'])
    })

    it('sync tells what changed, and what is gone', async () => {
      const [kept, gone] = [await add('kept'), await add('gone')]
      const first = (await agent.get('/api/v1/sync')).body
      expect(first.changed).toHaveLength(2)
      // Older than the cursor's overlap, or everything recent would come again.
      await instance.pg.query(
        `UPDATE tasks SET updated_at = updated_at - interval '1 minute' WHERE user_id = $1`,
        [user.id]
      )
      await agent.delete('/api/v1/tasks').send({ ids: [gone.id] })
      const second = (await agent.get(`/api/v1/sync?cursor=${first.cursor}`)).body
      expect(second).toMatchObject({ changed: [], ids: [kept.id], hasMore: false })
      await agent.patch(`/api/v1/tasks/${kept.id}`).send({ completed: true })
      const third = (await agent.get(`/api/v1/sync?cursor=${second.cursor}`)).body
      expect(third.changed.map((t) => [t.id, t.completed])).toEqual([[kept.id, true]])
      expect((await agent.get('/api/v1/sync?cursor=nope')).body.error.code).toBe('invalid_cursor')
    })

    it('sync pages through a large board', async () => {
      await instance.pg.query(
        `INSERT INTO tasks (title, user_id, position) SELECT 't' || i, $1, i FROM generate_series(1, 1200) i`,
        [user.id]
      )
      const seen = new Set()
      let answer = {}
      let calls = 0
      do {
        const query = answer.cursor ? `?cursor=${answer.cursor}` : ''
        answer = (await agent.get(`/api/v1/sync${query}`)).body
        answer.changed.forEach((t) => seen.add(t.id))
        calls++
      } while (answer.hasMore)
      expect(calls).toBe(3)
      expect(seen.size).toBe(1200)
      expect(new Set(answer.ids)).toEqual(seen)
    })
  })

  describe('batch', () => {
    it('runs in order, all or nothing', async () => {
      const a = await add('a')
      const ok = await agent.post('/api/v1/tasks/batch').send({
        operations: [
          { op: 'create', title: 'b' },
          { op: 'update', id: a.id, completed: true },
          { op: 'move', id: a.id, columnId: 'week' },
        ],
      })
      expect(ok.status).toBe(200)
      expect(ok.body.results[2]).toMatchObject({ id: a.id, completed: true, columnId: 'week' })

      const failed = await agent.post('/api/v1/tasks/batch').send({
        operations: [
          { op: 'delete', ids: [a.id] },
          { op: 'update', id: randomUUID(), completed: true },
        ],
      })
      expect(failed.status).toBe(404)
      expect(failed.body.error.message).toMatch(/^operations\[1\]/)
      expect(await titles()).toContain('a')
    })
  })

  describe('trash and activity', () => {
    it('a batch delete made with a token is seen and undone from the app', async () => {
      const tasks = [await add('one', { completed: true }), await add('two'), await add('three')]
      const { token } = (
        await agent
          .post('/api/v1/tokens')
          .send({ name: 'robot', access: 'write', expiresInDays: null })
      ).body
      const { default: request } = await import('supertest')
      await request(instance.app)
        .delete('/api/v1/tasks')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Client', 'my-script/1.0 <b>')
        .send({ ids: tasks.map((t) => t.id) })
      expect(await titles()).toEqual([])

      const log = await agent.get('/api/v1/activity?limit=1')
      const [entry] = log.body.items
      expect(entry).toMatchObject({
        channel: 'token',
        tokenName: 'robot',
        client: 'my-script/1.0 b',
        action: 'delete',
        count: 3,
      })
      expect(log.text).not.toMatch(/one|two|three/)
      expect(log.body.nextCursor).not.toBeNull()

      expect((await agent.get('/api/v1/trash')).body.items).toHaveLength(3)
      const back = await agent.post('/api/v1/trash/restore').send({ ids: entry.taskIds })
      expect(back.body.restored).toHaveLength(3)
      expect(await titles()).toEqual(['one', 'two', 'three'])
      expect((await agent.get('/api/v1/tasks')).body.items[0].completed).toBe(true)
    })

    it('clears the completed tasks of one column and board', async () => {
      await add('done', { completed: true })
      await add('open')
      await add('done elsewhere', { completed: true, columnId: 'week' })
      await add('done at home', { completed: true, type: 'perso' })
      const res = await agent
        .post('/api/v1/tasks/clear-completed')
        .send({ columnId: 'today', type: 'pro' })
      expect(res.body.deleted).toHaveLength(1)
      expect((await titles()).sort()).toEqual(['done at home', 'done elsewhere', 'open'])
    })

    it('importing a task that is in the trash brings it back; exporting leaves the trash out', async () => {
      const task = await add('kept in a file')
      const file = (await agent.get('/api/v1/export')).body
      await agent.delete('/api/v1/tasks').send({ ids: [task.id] })
      expect((await agent.get('/api/v1/export')).body.tasks).toEqual([])
      const reuse = await agent.post('/api/v1/tasks').send({ id: task.id, title: 'x' })
      expect(reuse.body.error.code).toBe('in_trash')
      expect((await agent.post('/api/v1/import?dryRun=true').send(file)).body.added).toBe(1)
      expect((await agent.post('/api/v1/import').send(file)).body.added).toBe(1)
      expect(await titles()).toEqual(['kept in a file'])
      expect((await agent.get('/api/v1/trash')).body.items).toEqual([])
    })

    it('purges old trash and old activity, and nothing else', async () => {
      const [old, recent] = [await add('old'), await add('recent')]
      await add('active')
      await agent.delete('/api/v1/tasks').send({ ids: [old.id, recent.id] })
      await instance.pg.query(
        `UPDATE tasks SET deleted_at = now() - interval '31 days' WHERE uid = $1`,
        [old.id]
      )
      await instance.pg.query(
        `UPDATE activity SET at = now() - interval '91 days' WHERE user_id = $1 AND action = 'create'`,
        [user.id]
      )
      const { purge } = await import('../maintenance.js')
      await purge()
      const trash = (await agent.get('/api/v1/trash')).body.items
      expect(trash.map((t) => t.id)).toEqual([recent.id])
      expect(await titles()).toEqual(['active'])
      const actions = (await agent.get('/api/v1/activity')).body.items.map((a) => a.action)
      expect(actions).toEqual(['delete'])
    })
  })

  it('never overwrites a task it cannot decrypt', async () => {
    const task = await add('secret')
    await instance.pg.query(`UPDATE tasks SET title = $1 WHERE uid = $2`, [
      `v1:${'A'.repeat(60)}`,
      task.id,
    ])
    expect((await agent.get(`/api/v1/tasks/${task.id}`)).body.unreadable).toBe(true)
    const res = await agent.patch(`/api/v1/tasks/${task.id}`).send({ title: 'x' })
    expect(res.body.error.code).toBe('unreadable')
    expect((await agent.patch(`/api/v1/tasks/${task.id}`).send({ completed: true })).status).toBe(
      200
    )
  })

  it('answers 401, not 500, once the account is gone', async () => {
    await instance.pg.query('DELETE FROM session WHERE user_id = $1', [user.id])
    await instance.pg.query('DELETE FROM account WHERE user_id = $1', [user.id])
    await instance.pg.query('DELETE FROM "user" WHERE id = $1', [user.id])
    const res = await agent.post('/api/v1/tasks').send({ title: 'ghost' })
    expect(res.status).toBe(401)
  })

  it('describes itself, without a token', async () => {
    const { default: request } = await import('supertest')
    const res = await request(instance.app).get('/api/v1/openapi.json')
    expect(res.body.paths['/tasks'].post.operationId).toBe('createTask')
    expect((await agent.get('/api/v1/nope')).body.error.code).toBe('not_found')
  })
})
