import { afterAll, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'

const PORT = 20_000 + Math.floor(Math.random() * 20_000)
const children = []
const start = (env) => {
  const child = spawn(process.execPath, ['scripts/sandbox.js'], {
    env: { PATH: process.env.PATH, SANDBOX_PORT: String(PORT), ...env },
  })
  children.push(child)
  child.output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (child.output += d))
  return child
}

describe('npm run sandbox', () => {
  afterAll(() => children.forEach((c) => c.kill('SIGKILL')))

  it('refuses to run in production', async () => {
    const child = start({ NODE_ENV: 'production' })
    expect(await new Promise((resolve) => child.on('close', resolve))).toBe(1)
    expect(child.output).toMatch(/never runs in production/)
  })

  it('gives a board of fake data and working tokens, with no settings', async () => {
    // A real database in the environment must not be used
    const child = start({ DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none' })
    await expect.poll(() => child.output, { timeout: 45_000 }).toMatch(/Server running/)
    const token = (kind) => new RegExp(`${kind} token\\s+(\\S+)`).exec(child.output)[1]
    const call = (key, init) =>
      fetch(`http://127.0.0.1:${PORT}/api/v1/tasks`, {
        ...init,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      })
    const { items } = await (await call(token('Read'))).json()
    expect(items.length).toBeGreaterThan(5)
    const create = { method: 'POST', body: JSON.stringify({ title: 'new' }) }
    expect((await call(token('Read'), create)).status).toBe(403)
    expect((await call(token('Write'), create)).status).toBe(201)
    const example = await fetch(`http://127.0.0.1:${PORT + 1}/today/kanban-api.js`)
    expect(await example.text()).toContain('createKanbanApi')
  }, 60_000)
})
