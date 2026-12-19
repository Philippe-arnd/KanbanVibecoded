import { describe, it, expect } from 'vitest'
import {
  MAX_DRAIN_MS,
  parseDrainMs,
  trackInflight,
  inflightCount,
  waitForIdle,
} from '../lifecycle.js'
import { EventEmitter } from 'node:events'

describe('parseDrainMs', () => {
  it('defaults to 10 s when unset, empty or invalid', () => {
    for (const raw of [undefined, '', '  ', '10s', 'abc', '-5'])
      expect(parseDrainMs(raw)).toBe(10_000)
  })
  it('accepts 0 (no drain) and plain numbers', () => {
    expect(parseDrainMs('0')).toBe(0)
    expect(parseDrainMs('4000')).toBe(4000)
  })
  it('caps the drain so shutdown ends before Coolify kills the container', () => {
    expect(parseDrainMs('60000')).toBe(MAX_DRAIN_MS)
  })
})

describe('in-flight tracking', () => {
  it('counts a request until its response closes, then waitForIdle resolves', async () => {
    const res = new EventEmitter()
    const before = inflightCount()
    trackInflight({}, res, () => {})
    expect(inflightCount()).toBe(before + 1)
    const idle = waitForIdle(2000, 10)
    setTimeout(() => res.emit('close'), 30)
    await idle
    expect(inflightCount()).toBe(before)
  })
  it('gives up after maxMs', async () => {
    const res = new EventEmitter()
    trackInflight({}, res, () => {})
    const t = Date.now()
    await waitForIdle(50, 10)
    expect(Date.now() - t).toBeGreaterThanOrEqual(45)
    res.emit('close')
  })
})
