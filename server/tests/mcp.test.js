import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import request from 'supertest'
import { startInstance } from './helpers/instance.js'

describe('MCP server', () => {
  let instance, http, url, me, write, read
  const clients = []

  async function connect(token) {
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}`, 'X-Client': 'test/1.0' } },
      })
    )
    clients.push(client)
    return client
  }
  const newToken = async (user, access) =>
    (await user.agent.post('/api/v1/tokens').send({ name: access, access, expiresInDays: 1 })).body
      .token
  const call = async (client, name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    const [{ text }] = result.content
    return result.isError ? { error: text } : JSON.parse(text)
  }

  beforeAll(async () => {
    instance = await startInstance()
    http = instance.app.listen(0, '127.0.0.1')
    await new Promise((resolve) => http.once('listening', resolve))
    url = `http://127.0.0.1:${http.address().port}/mcp`
    me = await instance.signUp()
    write = await connect(await newToken(me, 'write'))
    read = await connect(await newToken(me, 'read'))
  }, 30_000)
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.close()))
    http.closeAllConnections()
    http.close()
    await instance.stop()
  })

  it('shows read tokens the read tool only', async () => {
    expect((await read.listTools()).tools.map((t) => t.name)).toEqual(['list_tasks', 'show_board'])
    const { tools } = await write.listTools()
    expect(tools.map((t) => t.name)).toEqual([
      'list_tasks',
      'show_board',
      'create_task',
      'update_task',
      'move_task',
      'delete_tasks',
    ])
    expect(tools.find((t) => t.name === 'delete_tasks').annotations.destructiveHint).toBe(true)
    // A hidden tool is not callable either
    const refused = await read
      .callTool({ name: 'create_task', arguments: { title: 'x' } })
      .catch(() => ({ isError: true }))
    expect(refused.isError).toBe(true)
    expect((await call(read, 'list_tasks', { completed: 'all' })).tasks).toEqual([])
  })

  it('shows a board described by settings, with a page that needs nothing from outside', async () => {
    const other = await instance.signUp()
    const mine = await connect(await newToken(other, 'write'))
    const b = await call(mine, 'create_task', { title: 'Bank', column: 'week', board: 'perso' })
    const a = await call(mine, 'create_task', { title: 'Accounts', column: 'week' })
    await call(mine, 'create_task', { title: 'Someday', column: 'later' })

    const week = await call(mine, 'show_board', {
      heading: 'Ma semaine',
      columns: ['week', 'today'],
      sortBy: 'title',
    })
    expect(week.groups.map((g) => [g.key, g.tasks.map((t) => t.id)])).toEqual([
      ['today', []],
      ['week', [a.id, b.id]],
    ])
    // The answer holds the settings: the page sends them back to refresh
    expect(await call(mine, 'show_board', week.view)).toEqual(week)
    const byBoard = await call(mine, 'show_board', { groupBy: 'board', search: 'bank' })
    expect(byBoard.groups.map((g) => g.tasks.length)).toEqual([0, 1])

    const tool = (await mine.listTools()).tools.find((t) => t.name === 'show_board')
    const { contents } = await mine.readResource({ uri: tool._meta.ui.resourceUri })
    expect(contents[0].mimeType).toBe('text/html;profile=mcp-app')
    expect(contents[0].text).toContain('const App = ')
    expect(contents[0].text).not.toMatch(/<(script|link|img)[^>]+(src|href)=/)
  })

  it('creates, lists today, moves to the week, completes, deletes', async () => {
    const a = await call(write, 'create_task', { title: 'Call the bank', board: 'perso' })
    const b = await call(write, 'create_task', { title: 'Write', subtasks: ['one', 'two'] })
    expect(b.subtasks.map((st) => st.title)).toEqual(['one', 'two'])
    expect((await call(write, 'list_tasks', { column: 'today' })).tasks).toEqual([a, b])
    expect((await call(write, 'list_tasks', { search: 'BANK' })).tasks).toEqual([a])

    const { moved } = await call(write, 'move_task', { taskIds: [b.id, a.id], column: 'week' })
    expect(moved.map((t) => t.column)).toEqual(['week', 'week'])
    const week = (await call(write, 'list_tasks', { column: 'week' })).tasks
    expect(week.map((t) => t.id)).toEqual([b.id, a.id])

    const done = await call(write, 'update_task', { taskId: a.id, completed: true })
    expect(done.completed).toBe(true)
    // Open tasks only, unless asked
    expect((await call(write, 'list_tasks')).tasks.map((t) => t.id)).toEqual([b.id])

    expect(await call(write, 'delete_tasks', { taskIds: [a.id] })).toEqual({ deleted: [a.id] })
    expect(await call(write, 'delete_tasks', { taskIds: [a.id] })).toMatchObject({
      notFound: [a.id],
    })
    const { body } = await me.agent.get('/api/v1/activity')
    expect(body.items[0]).toMatchObject({
      channel: 'mcp',
      tokenName: 'write',
      client: 'test/1.0',
      action: 'delete',
    })
  })

  it('keeps the order given when moving several tasks next to another', async () => {
    const ids = []
    for (const title of ['x', 'y', 'z']) {
      ids.push((await call(write, 'create_task', { title, column: 'later' })).id)
    }
    const [x, y, z] = ids
    const order = async () =>
      (await call(write, 'list_tasks', { column: 'later' })).tasks.map((t) => t.id)
    await call(write, 'move_task', { taskIds: [z, y], before: x })
    expect(await order()).toEqual([z, y, x])
    await call(write, 'move_task', { taskIds: [y, z], after: x })
    expect(await order()).toEqual([x, y, z])
  })

  it('explains what is wrong, and never reaches another account', async () => {
    const task = await call(write, 'create_task', { title: 'mine' })
    expect((await call(write, 'update_task', { taskId: task.id })).error).toMatch(/Nothing to/)
    expect((await call(write, 'move_task', { taskIds: [task.id] })).error).toMatch(/Say where/)
    const other = await connect(await newToken(await instance.signUp(), 'write'))
    const stolen = await call(other, 'update_task', { taskId: task.id, title: 'stolen' })
    expect(stolen.error).toMatch(/^not_found/)
    expect(await call(other, 'delete_tasks', { taskIds: [task.id] })).toMatchObject({ deleted: [] })
  })

  it('still answers a client of the previous protocol', async () => {
    const send = (method, params) =>
      request(http)
        .post('/mcp')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 1, method, params })
    const token = await newToken(me, 'read')
    const hello = await send('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'old', version: '1' },
    })
    expect(hello.status).toBe(200)
    expect(hello.text).toContain('"protocolVersion":"2025-11-25"')
    expect((await send('tools/list', {})).text).toContain('list_tasks')
  })

  it('wants a token: neither the session cookie nor another site opens it', async () => {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
    const cookie = await me.agent.post('/mcp').send(body)
    expect(cookie.status).toBe(401)
    expect(cookie.headers['www-authenticate']).toContain('resource_metadata')
    const bad = await request(http).post('/mcp').set('Authorization', 'Bearer kbn_no').send(body)
    expect(bad.status).toBe(401)
    const token = await newToken(me, 'read')
    const page = await request(http)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', 'https://evil.example')
      .send(body)
    expect(page.status).toBe(403)
    expect(page.headers['access-control-allow-origin']).toBeUndefined()
  })
})
