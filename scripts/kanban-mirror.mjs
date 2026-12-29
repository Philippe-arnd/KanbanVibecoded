#!/usr/bin/env node
// Keeps a copy of your board in a folder you control. One file, no dependency:
// copy it anywhere with Node.js 20 or later. How to run it: docs/mirror.md.
//
//   KANBAN_URL         your instance, e.g. https://kanban.example.org
//   KANBAN_TOKEN_FILE  a file holding a read token (or KANBAN_TOKEN: the token)
//   KANBAN_DIR         the folder to write to
//   KANBAN_KEEP        how many dated copies to keep (default 30)
//
// Writes board.json (importable in the app), pro.md and perso.md (to read), and
// history/YYYY-MM-DD.json. Nothing is touched when the board has not changed,
// nor when anything fails: the previous copy stays, and the exit code is 1.
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'

const COLUMNS = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: 'This week',
  month: 'This month',
  later: 'Later',
}
const BOARDS = { pro: 'Pro', perso: 'Personal' }

async function settings(env) {
  const { KANBAN_URL: url, KANBAN_DIR: dir, KANBAN_TOKEN_FILE: tokenFile } = env
  if (!url || !dir) throw new Error('Set KANBAN_URL and KANBAN_DIR.')
  const { protocol, hostname } = new URL(url)
  if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) {
    throw new Error('KANBAN_URL must start with https://: the token would travel in clear.')
  }
  const token = (tokenFile ? await readFile(tokenFile, 'utf8') : (env.KANBAN_TOKEN ?? '')).trim()
  if (!token) throw new Error('Set KANBAN_TOKEN_FILE or KANBAN_TOKEN.')
  const keep = Number(env.KANBAN_KEEP ?? 30)
  if (!Number.isInteger(keep) || keep < 1) throw new Error('KANBAN_KEEP must be 1 or more.')
  return { url: url.replace(/\/+$/, ''), dir: path.resolve(dir), token, keep }
}

async function download({ url, token }) {
  const res = await fetch(`${url}/api/v1/export`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Client': 'kanban-mirror/1.0' },
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({}))
    throw new Error(`The server answered ${res.status}: ${error?.message ?? 'no details'}`)
  }
  const file = await res.json()
  if (file?.format !== 'kanban-export' || !Array.isArray(file.tasks)) {
    throw new Error('The answer is not a Kanban export.')
  }
  return file
}

// A title is text: nothing in it may turn into Markdown or break the line.
const plain = (title) => title.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#|~]/g, '\\$&')
const box = ({ completed, title }) => `- [${completed ? 'x' : ' '}] ${plain(title)}`

function toMarkdown(tasks, name) {
  const lines = [`# ${name}`]
  // Columns of a newer version would come last rather than be lost
  const columns = new Set([...Object.keys(COLUMNS), ...tasks.map((t) => t.columnId)])
  for (const column of columns) {
    const inColumn = tasks.filter((t) => t.columnId === column)
    if (inColumn.length === 0) continue
    lines.push('', `## ${COLUMNS[column] ?? column}`, '')
    for (const task of inColumn) {
      lines.push(box(task), ...task.subtasks.map((st) => `  ${box(st)}`))
    }
  }
  return `${lines.join('\n')}\n`
}

// What tells two boards apart: not when, nor by which version, they were exported.
const contentOf = ({ tasks, unreadable }) => JSON.stringify([tasks, unreadable])

async function readBoard(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null // absent or damaged: written again
  }
}

/** The new file replaces the old one in one step: never a half-written copy. */
async function replace(file, text) {
  const temporary = `${file}.tmp-${process.pid}`
  try {
    const handle = await open(temporary, 'w', 0o600)
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, file)
  } catch (e) {
    await rm(temporary, { force: true })
    throw e
  }
}

const isDated = (name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)

// The first state of each day that differs from the last copy: a deletion made
// today never replaces what this morning's copy holds.
async function keepHistory(dir, board, json, keep) {
  const folder = path.join(dir, 'history')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const copies = (await readdir(folder)).filter(isDated).sort()
  const today = `${new Date().toISOString().slice(0, 10)}.json`
  const last = copies.at(-1) && (await readBoard(path.join(folder, copies.at(-1))))
  if (copies.includes(today) && last) return
  if (last && contentOf(last) === contentOf(board)) return
  await replace(path.join(folder, today), json)
  const all = [...new Set([...copies, today])].sort()
  for (const old of all.slice(0, -keep)) await rm(path.join(folder, old))
}

async function main() {
  const { dir, keep, ...server } = await settings(process.env)
  const board = await download(server)
  const json = `${JSON.stringify(board, null, 2)}\n`
  await mkdir(dir, { recursive: true, mode: 0o700 })

  await keepHistory(dir, board, json, keep)
  const pages = Object.fromEntries(Object.keys(BOARDS).map((type) => [type, []]))
  for (const task of board.tasks) (pages[task.type] ??= []).push(task)
  for (const [type, tasks] of Object.entries(pages)) {
    if (!/^\w+$/.test(type)) throw new Error('Unexpected board name in the export.')
    const file = path.join(dir, `${type}.md`)
    const text = toMarkdown(tasks, BOARDS[type] ?? type)
    if ((await readFile(file, 'utf8').catch(() => null)) !== text) await replace(file, text)
  }
  // Last: a run stopped before this point starts again next time.
  const current = path.join(dir, 'board.json')
  const before = await readBoard(current)
  const changed = !before || contentOf(before) !== contentOf(board)
  if (changed) await replace(current, json)

  console.log(`${board.tasks.length} tasks, ${changed ? 'copy updated' : 'no change'}: ${dir}`)
  if (board.unreadable?.length > 0) {
    console.error(`${board.unreadable.length} tasks could not be decrypted by the server.`)
  }
}

main().catch((e) => {
  console.error(`Mirror failed, the previous copy is untouched. ${e.cause?.message ?? e.message}`)
  process.exitCode = 1
})
