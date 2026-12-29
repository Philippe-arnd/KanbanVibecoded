import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../openlens.js', () => ({ lensTrack: vi.fn() }))
const { HistoryDialog } = await import('./HistoryDialog')

const at = '2026-12-29T10:00:00.000Z'
const json = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body })

describe('HistoryDialog', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('undoes what a token deleted, in one click', async () => {
    let trash = ['a', 'b'].map((id) => ({ id, title: `task ${id}`, deletedAt: at }))
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        if (url.includes('/restore')) trash = []
        if (url.includes('/trash')) return json({ items: trash, restored: [] })
        const entry = { channel: 'token', tokenName: 'robot', client: null, at }
        return json({
          items: [
            { ...entry, id: 2, action: 'delete', count: 2, taskIds: ['a', 'b'] },
            { ...entry, id: 1, action: 'create', count: 1, taskIds: ['a'] },
          ],
          nextCursor: null,
        })
      })
    )
    const onRestored = vi.fn()
    const onClose = vi.fn()
    render(<HistoryDialog onClose={onClose} onRestored={onRestored} />)
    // Only the deletion can be undone
    fireEvent.click(await screen.findByText('Undo'))
    await waitFor(() => expect(onRestored).toHaveBeenCalledOnce())
    const [, init] = fetch.mock.calls.find(([url]) => url.includes('/restore'))
    expect(JSON.parse(init.body)).toEqual({ ids: ['a', 'b'] })
    expect(await screen.findByText('The trash is empty.')).toBeTruthy()
    expect(screen.queryByText('Undo')).toBeNull()
    // Escape works even once the focused button is gone
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
