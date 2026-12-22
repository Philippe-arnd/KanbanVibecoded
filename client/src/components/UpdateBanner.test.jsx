import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { UpdateBanner } from './UpdateBanner'
import { trackWork } from '../utils/pendingWork'

const page = (hash) =>
  `<html><head><script type="module" crossorigin src="/assets/index-${hash}.js"></script></head></html>`
const TEXT = 'A new version is available.'

let online
let fetchMock
let reload

const comeBack = async (afterMs = 61_000) => {
  vi.setSystemTime(Date.now() + afterMs)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(10)
  })
}
const clickUpdate = () =>
  act(async () => {
    fireEvent.click(screen.getByText('Update'))
    await vi.advanceTimersByTimeAsync(10)
  })

beforeEach(() => {
  vi.useFakeTimers()
  document.head.innerHTML = '<script type="module" src="/assets/index-old.js"></script>'
  online = 'old'
  reload = vi.fn()
  fetchMock = vi.fn(async () => ({ ok: true, text: async () => page(online) }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.head.innerHTML = ''
})

describe('UpdateBanner', () => {
  it('says nothing while the app is up to date or offline', async () => {
    render(<UpdateBanner reload={reload} />)
    await comeBack()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fetchMock.mockRejectedValue(new Error('offline'))
    await comeBack()
    expect(screen.queryByText(TEXT)).toBeNull()
  })

  it('offers the new version on coming back, and reloads only when asked', async () => {
    render(<UpdateBanner reload={reload} />)
    online = 'new'
    await comeBack(1000)
    expect(fetchMock).not.toHaveBeenCalled() // once a minute at most
    await comeBack()
    screen.getByText(TEXT)
    expect(reload).not.toHaveBeenCalled()
    await clickUpdate()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits for the writes in flight, and those they start', async () => {
    let created
    let edited
    trackWork(new Promise((resolve) => (created = resolve))).then(() =>
      trackWork(new Promise((resolve) => (edited = resolve)))
    )
    render(<UpdateBanner reload={reload} />)
    online = 'new'
    await comeBack()
    await clickUpdate()
    await act(async () => {
      created()
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(reload).not.toHaveBeenCalled()
    await act(async () => {
      edited()
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not wait forever on a hanging network', async () => {
    trackWork(new Promise(() => {}))
    render(<UpdateBanner reload={reload} />)
    online = 'new'
    await comeBack()
    await clickUpdate()
    expect(reload).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTimeAsync(10_000))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
