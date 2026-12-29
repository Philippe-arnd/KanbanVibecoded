import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import request from 'supertest'
import { startInstance } from './helpers/instance.js'

// Everything but the export's own metadata.
const content = ({ tasks, unreadable }) => ({ tasks, unreadable })
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const task = (n, extra) => ({
  id: uid(n),
  title: `Task ${n}`,
  columnId: 'today',
  type: 'pro',
  completed: false,
  position: n,
  createdAt: '2026-03-01T10:00:00.000Z',
  subtasks: [],
  ...extra,
})
const file = (tasks, extra) => ({
  format: 'kanban-export',
  version: 1,
  exportedAt: '2026-12-29T10:00:00.000Z',
  appVersion: 'abc1234',
  tasks,
  unreadable: [],
  ...extra,
})

describe('export and import', () => {
  let home, away
  beforeAll(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    home = await startInstance()
    away = await startInstance()
  }, 60_000)
  afterAll(async () => {
    await home?.stop()
    await away?.stop()
    vi.unstubAllEnvs()
  })

  const exportOf = async (user) => {
    const res = await user.agent.get('/api/v1/export')
    expect(res.status).toBe(200)
    return res.body
  }
  const importTo = (user, body, query = '') =>
    user.agent
      .post(`/api/v1/import${query}`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body))

  it('restores the same board for another user, database and key', async () => {
    const alice = await home.signUp()
    await alice.agent.post('/api/tasks').send({
      title: 'Été "à" l’eau 🌊',
      position: 2.5,
      columnId: 'week',
      type: 'perso',
      completed: true,
      subtasks: [{ id: 'a', title: 'first', completed: true }],
    })
    await alice.agent.post('/api/tasks').send({ title: 'Second', position: 1 })
    // A row from before the nullable columns were always written.
    await home.pg.query(
      `INSERT INTO tasks (title, user_id, position, completed, type, subtasks, created_at)
       VALUES ('', $1, 3, NULL, NULL, NULL, NULL)`,
      [alice.id]
    )
    const res = await alice.agent.get('/api/v1/export')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers['content-disposition']).toMatch(/kanban-\d{4}-\d\d-\d\d\.json/)
    const first = res.body
    expect(first.tasks.map((t) => t.title)).toEqual(['Second', 'Été "à" l’eau 🌊', ''])

    const bob = await away.signUp()
    const imported = await importTo(bob, first)
    expect(imported.body).toEqual({ dryRun: false, added: 3, alreadyPresent: 0, unreadable: 0 })
    expect(content(await exportOf(bob))).toEqual(content(first))

    const { rows } = await away.pg.query('SELECT title FROM tasks WHERE user_id = $1', [bob.id])
    expect(rows.filter((r) => r.title).every((r) => r.title.startsWith('v1:'))).toBe(true)
  })

  it('adds nothing the second time, and leaves changed tasks alone', async () => {
    const user = await home.signUp()
    const body = file([task(1), task(2)])
    expect((await importTo(user, body)).body.added).toBe(2)
    const [row] = (await user.agent.get('/api/tasks')).body
    await user.agent.put(`/api/tasks/${row.id}`).send({ title: 'Changed since' })

    expect((await importTo(user, body)).body).toMatchObject({ added: 0, alreadyPresent: 2 })
    expect((await exportOf(user)).tasks.map((t) => t.title)).toEqual(['Changed since', 'Task 2'])
  })

  it('previews without writing', async () => {
    const user = await home.signUp()
    await importTo(user, file([task(1)]))
    const res = await importTo(user, file([task(1), task(2)]), '?dryRun=true')
    expect(res.body).toEqual({ dryRun: true, added: 1, alreadyPresent: 1, unreadable: 0 })
    expect((await exportOf(user)).tasks).toHaveLength(1)
  })

  it('keeps two users of one instance apart', async () => {
    const [a, b] = [await home.signUp(), await home.signUp()]
    await importTo(a, file([task(1)]))
    expect((await importTo(b, file([task(1)]))).body.added).toBe(1)
    expect((await exportOf(a)).tasks).toHaveLength(1)
  })

  it.each([
    ['a wrong value', file([task(1), task(2, { columnId: 'someday' })]), /^tasks\[1\]\.columnId/],
    [
      'a wrong subtask',
      file([task(1, { subtasks: [{ id: 'a', title: 1, completed: false }] })]),
      /^tasks\[0\]\.subtasks\[0\]\.title/,
    ],
    ['the same id twice', file([task(1), task(1)]), /tasks\[1\]\.id: same id as tasks\[0\]/],
    ['a newer version', file([task(1)], { version: 2 }), /Update the app/],
    ['another file', { hello: 'world' }, /not a Kanban export/],
    ['a list', [], /not a Kanban export/],
  ])('refuses %s and changes nothing', async (_, body, message) => {
    const user = await home.signUp()
    const res = await importTo(user, body)
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'invalid_file' })
    expect(res.body.error.message).toMatch(message)
    expect((await exportOf(user)).tasks).toEqual([])
  })

  it('lists a task that does not decrypt, without a made-up title', async () => {
    const user = await home.signUp()
    await importTo(user, file([task(1), task(2)]))
    await home.pg.query(
      `UPDATE tasks SET title = 'v1:${'A'.repeat(60)}' WHERE user_id = $1 AND uid = $2`,
      [user.id, uid(2)]
    )
    const exported = await exportOf(user)
    expect(exported.tasks.map((t) => t.id)).toEqual([uid(1)])
    expect(exported.unreadable).toEqual([
      expect.objectContaining({ id: uid(2), columnId: 'today' }),
    ])
    expect(JSON.stringify(exported)).not.toMatch(/unreadable task/)

    const other = await home.signUp()
    expect((await importTo(other, exported)).body).toMatchObject({ added: 1, unreadable: 1 })
  })

  it('imports back a board of more than 4 MB', async () => {
    const user = await home.signUp()
    const big = file(
      Array.from({ length: 1500 }, (_, i) => task(i + 1, { title: 'x'.repeat(3500) }))
    )
    expect(JSON.stringify(big).length).toBeGreaterThan(4 * 1024 * 1024)
    expect((await importTo(user, big)).body.added).toBe(1500)
    const other = await home.signUp()
    expect((await importTo(other, await exportOf(user))).body.added).toBe(1500)
  }, 60_000)

  it('refuses a file above the limit with a clear message', async () => {
    const user = await home.signUp()
    const res = await importTo(user, { pad: 'x'.repeat(26 * 1024 * 1024) })
    expect(res.status).toBe(413)
    expect(res.body.error).toEqual({
      code: 'too_large',
      message: 'The request is larger than 25 MB.',
    })
  }, 30_000)

  it('needs a session, checked before the body is read', async () => {
    expect((await request(home.app).get('/api/v1/export')).status).toBe(401)
    const res = await request(home.app)
      .post('/api/v1/import')
      .set('Content-Type', 'application/json')
      .send('{not json')
    expect(res.status).toBe(401)
  })
})
