import React, { useRef, useState } from 'react'
import { Database, Download, Upload, Loader2 } from 'lucide-react'
import { Button, Dialog } from './Dialog'
import { exportBoard, importBoard } from '../lib/board-file'
import { lensTrack } from '../openlens.js'
import { settleWork } from '../utils/pendingWork'

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// "Your data": take the whole board out as one file, or add a file's tasks.
export function DataDialog({ onClose, onImported }) {
  const fileInput = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null) // { text, name, added, alreadyPresent, unreadable }
  const [done, setDone] = useState('')

  const run = async (action) => {
    setBusy(true)
    setError('')
    setDone('')
    try {
      await action()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const download = () =>
    run(async () => {
      await settleWork() // the last edits first: the file is made from the server's copy
      const unreadable = await exportBoard()
      lensTrack('board_exported')
      setDone(
        unreadable > 0
          ? `Exported. ${plural(unreadable, 'task')} could not be read and ${unreadable === 1 ? 'is' : 'are'} only listed in the file.`
          : 'Your file is ready.'
      )
    })

  const choose = (e) => {
    const [file] = e.target.files
    e.target.value = '' // the same file can be chosen again
    if (!file) return
    setPreview(null)
    run(async () => {
      const text = await file.text()
      setPreview({ text, name: file.name, ...(await importBoard(text, { dryRun: true })) })
    })
  }

  const confirm = () =>
    run(async () => {
      const { added } = await importBoard(preview.text)
      setPreview(null)
      lensTrack('board_imported')
      setDone(`${plural(added, 'task')} added to your board.`)
      onImported()
    })

  return (
    <Dialog title="Your data" Icon={Database} onClose={onClose}>
      <section data-feature="export-board" className="space-y-3">
        <h3 className="font-bold">Take your board with you</h3>
        <p className="text-sm">
          One file with every task of both boards, in plain text. You can read it without this app,
          and import it into any other instance. Keep it somewhere safe: it is not encrypted.
        </p>
        <Button onClick={download} disabled={busy} data-feature="export-board" color="bg-[#88D8B0]">
          <Download size={18} aria-hidden="true" /> Export my board
        </Button>
      </section>

      <section data-feature="import-board" className="space-y-3 border-t-2 border-black pt-6">
        <h3 className="font-bold">Import a file</h3>
        <p className="text-sm">
          Adds the tasks of an exported file. Nothing on your board is changed or deleted, and tasks
          you already have are skipped.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          onChange={choose}
          aria-label="Export file"
          className="hidden"
        />
        {!preview && (
          <Button
            onClick={() => fileInput.current.click()}
            disabled={busy}
            data-feature="import-board"
          >
            <Upload size={18} aria-hidden="true" /> Choose a file
          </Button>
        )}
        {preview && (
          <div className="bg-white border-2 border-black p-4 space-y-3 text-sm">
            <p className="font-bold break-all">{preview.name}</p>
            <ul className="list-disc pl-5">
              <li>{plural(preview.added, 'task')} to add</li>
              {preview.alreadyPresent > 0 && (
                <li>{preview.alreadyPresent} already on your board</li>
              )}
              {preview.unreadable > 0 && (
                <li>{preview.unreadable} unreadable when exported: cannot be imported</li>
              )}
            </ul>
            <div className="flex gap-3">
              {preview.added > 0 && (
                <Button
                  onClick={confirm}
                  disabled={busy}
                  data-feature="import-board"
                  color="bg-[#88D8B0]"
                >
                  Add {plural(preview.added, 'task')}
                </Button>
              )}
              <Button onClick={() => setPreview(null)} disabled={busy} color="bg-white">
                Cancel
              </Button>
            </div>
          </div>
        )}
      </section>

      <div aria-live="polite" className="text-sm font-bold empty:hidden">
        {busy && <Loader2 className="animate-spin" size={18} aria-label="Working" />}
        {error && <p className="text-red-700 break-words">{error}</p>}
        {done && <p>{done}</p>}
      </div>
    </Dialog>
  )
}
