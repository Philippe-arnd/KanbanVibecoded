import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { startInstance } from './helpers/instance.js'

describe('kanban-mirror', { timeout: 40_000 }, () => {
  let instance, http, me, token, dir, env

  const mirror = (more = {}) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        ['scripts/kanban-mirror.mjs'],
        { env: { PATH: process.env.PATH, ...env, ...more } },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })
      )
    })
  /** Every file: its content and when it was written. */
  async function snapshot() {
    const files = {}
    for (const name of await readdir(dir, { recursive: true })) {
      const file = path.join(dir, name)
      const info = await stat(file)
      if (info.isFile()) files[name] = [await readFile(file, 'utf8'), info.mtimeMs]
    }
    return files
  }

  beforeAll(async () => {
    instance = await startInstance()
    http = instance.app.listen(0, '127.0.0.1')
    await new Promise((resolve) => http.once('listening', resolve))
    me = await instance.signUp()
    const { body } = await me.agent
      .post('/api/v1/tokens')
      .send({ name: 'mirror', access: 'read', expiresInDays: 1 })
    token = body
    dir = await mkdtemp(path.join(os.tmpdir(), 'mirror-'))
    const tokenFile = path.join(dir, '..', `${path.basename(dir)}.token`)
    await writeFile(tokenFile, `${token.token}\n`)
    env = {
      KANBAN_URL: `http://127.0.0.1:${http.address().port}/`,
      KANBAN_TOKEN_FILE: tokenFile,
      KANBAN_DIR: dir,
    }
  }, 30_000)
  afterAll(async () => {
    http.closeAllConnections()
    http.close()
    await instance.stop()
    await rm(dir, { recursive: true, force: true })
    await rm(env.KANBAN_TOKEN_FILE, { force: true })
  })

  it('writes a copy to import and pages to read, and nothing when nothing changed', async () => {
    const add = (task) => me.agent.post('/api/v1/tasks').send(task).expect(201)
    await add({ title: 'Send *the*\nquote', subtasks: [{ title: 'prices', completed: true }] })
    await add({ title: 'Fix <b>bike</b>', type: 'perso', columnId: 'week', completed: true })
    expect(await mirror()).toMatchObject({ code: 0, stderr: '' })

    const first = await snapshot()
    const today = new Date().toISOString().slice(0, 10)
    expect(Object.keys(first).sort()).toEqual(
      ['board.json', `history/${today}.json`, 'perso.md', 'pro.md'].sort()
    )
    expect(first['pro.md'][0]).toBe(
      '# Pro\n\n## Today\n\n- [ ] Send \\*the\\* quote\n  - [x] prices\n'
    )
    expect(first['perso.md'][0]).toContain('- [x] Fix \\<b\\>bike\\</b\\>')

    expect(await mirror()).toMatchObject({ code: 0 })
    expect(await snapshot()).toEqual(first)

    // Another instance (here another account) takes the copy
    const other = await instance.signUp()
    const res = await other.agent
      .post('/api/v1/import')
      .set('Content-Type', 'application/json')
      .send(first['board.json'][0])
    expect(res.body).toMatchObject({ added: 2 })
  })

  it('keeps what was deleted today in the dated copy, and only the last copies', async () => {
    const history = path.join(dir, 'history')
    await writeFile(path.join(history, '2020-01-01.json'), '{}')
    await writeFile(path.join(history, 'notes.txt'), 'mine')
    const { items } = (await me.agent.get('/api/v1/tasks')).body
    await me.agent
      .delete('/api/v1/tasks')
      .send({ ids: items.map((t) => t.id) })
      .expect(200)
    expect(await mirror()).toMatchObject({ code: 0 })
    const files = await snapshot()
    const today = `history/${new Date().toISOString().slice(0, 10)}.json`
    expect(JSON.parse(files['board.json'][0]).tasks).toEqual([])
    expect(JSON.parse(files[today][0]).tasks).toHaveLength(2)

    // A new day: today's copy becomes an old one
    await writeFile(path.join(history, '2020-01-02.json'), files[today][0])
    await rm(path.join(dir, today))
    expect(await mirror({ KANBAN_KEEP: '2' })).toMatchObject({ code: 0 })
    expect((await readdir(history)).sort()).toEqual([
      '2020-01-02.json',
      path.basename(today),
      'notes.txt',
    ])
  })

  it('leaves the previous copy alone when it fails, and says why', async () => {
    const before = await snapshot()
    const down = await mirror({ KANBAN_URL: 'http://127.0.0.1:1' })
    expect(down.code).toBe(1)
    expect(down.stderr).toMatch(/previous copy is untouched/)
    const clear = await mirror({ KANBAN_URL: 'http://kanban.example.org' })
    expect(clear).toMatchObject({ code: 1 })
    expect(clear.stderr).toMatch(/https/)

    await me.agent.delete(`/api/v1/tokens/${token.id}`).expect(200)
    const revoked = await mirror()
    expect(revoked.code).toBe(1)
    expect(revoked.stderr).toMatch(/401: This token is unknown, revoked or expired/)
    expect(revoked.stderr + revoked.stdout).not.toContain(token.token)
    expect(await snapshot()).toEqual(before)
  })
})
