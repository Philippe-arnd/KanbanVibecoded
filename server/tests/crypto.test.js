import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import AES from 'crypto-js/aes.js'

const MASTER = Buffer.alloc(32, 1).toString('base64')
let c

beforeAll(async () => {
  vi.stubEnv('TASKS_ENCRYPTION_KEY', MASTER)
  vi.stubEnv('LEGACY_ENCRYPTION_KEY', 'old-key')
  vi.resetModules()
  c = await import('../crypto.js')
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('server/crypto.js', () => {
  it('round-trips a title, with a fresh IV each time', () => {
    const a = c.encryptText('héllo wörld', 'u1')
    const b = c.encryptText('héllo wörld', 'u1')
    expect(a).toMatch(/^v1:/)
    expect(a).not.toBe(b)
    expect(c.decryptText(a, 'u1')).toBe('héllo wörld')
  })

  it("does not decrypt with another user's key", () => {
    const a = c.encryptText('secret', 'u1')
    expect(() => c.decryptText(a, 'u2')).toThrow()
  })

  it('rejects a tampered value', () => {
    const a = c.encryptText('secret', 'u1')
    const tampered = a.slice(0, -2) + (a.endsWith('A') ? 'BB' : 'AA')
    expect(() => c.decryptText(tampered, 'u1')).toThrow()
  })

  it('reads legacy crypto-js values and plain text', () => {
    expect(c.decryptText(AES.encrypt('old', 'old-key').toString(), 'u1')).toBe('old')
    expect(c.decryptText('never encrypted', 'u1')).toBe('never encrypted')
  })

  it('unwraps legacy ciphertext sent by a stale browser bundle', () => {
    const wrapped = c.encryptText(AES.encrypt('from old tab', 'old-key').toString(), 'u1')
    expect(c.decryptText(wrapped, 'u1')).toBe('from old tab')
  })

  it('encrypts and decrypts task fields, subtasks included', () => {
    const enc = c.encryptTaskFields(
      { title: 'T', subtasks: [{ id: 'a', title: 'S', completed: true }], position: 1 },
      'u1'
    )
    expect(enc.title).toMatch(/^v1:/)
    expect(enc.subtasks[0].title).toMatch(/^v1:/)
    expect(enc.position).toBe(1)
    expect(c.decryptTask({ id: 1, ...enc }, 'u1')).toMatchObject({
      title: 'T',
      subtasks: [{ id: 'a', title: 'S', completed: true }],
    })
  })

  it('tells which rows still need re-encryption', () => {
    expect(c.needsReencryption({ title: 'plain', subtasks: [] })).toBe(true)
    expect(
      c.needsReencryption({ title: c.encryptText('x', 'u'), subtasks: [{ title: 'p' }] })
    ).toBe(true)
    expect(c.needsReencryption({ title: c.encryptText('x', 'u'), subtasks: [] })).toBe(false)
  })

  it('refuses a master key of the wrong size', async () => {
    vi.stubEnv('TASKS_ENCRYPTION_KEY', Buffer.alloc(16).toString('base64'))
    vi.resetModules()
    await expect(import('../crypto.js')).rejects.toThrow(/32 bytes/)
    vi.stubEnv('TASKS_ENCRYPTION_KEY', MASTER)
  })
})
