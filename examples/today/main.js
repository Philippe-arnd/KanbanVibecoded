// A different front-end for the same board: today's tasks, one at a time.
// It only uses the public API, through the generated client (a copy of
// client/src/lib/kanban-api.js, which `npm run sandbox` serves next to this file).
import { createKanbanApi } from './kanban-api.js'

const $ = (id) => document.getElementById(id)
let api
let queue = []

const say = (text) => ($('message').textContent = text)

function show() {
  const [task] = queue
  $('focus').hidden = !task
  say(task ? '' : 'Nothing left for today. 🎉')
  if (!task) return
  $('left').textContent = `${queue.length} left today`
  $('title').textContent = task.title // text, never HTML
  $('steps').replaceChildren(
    ...task.subtasks.map((step) => {
      const box = Object.assign(document.createElement('input'), {
        type: 'checkbox',
        checked: step.completed,
        disabled: task.unreadable,
        onchange: () => tick(task, step.id, box.checked),
      })
      const label = document.createElement('label')
      label.append(box, ' ', step.title)
      const item = document.createElement('li')
      item.append(label)
      return item
    })
  )
}

async function load() {
  queue = []
  let cursor
  do {
    const page = await api.listTasks({ columnId: 'today', completed: 'false', cursor })
    queue.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  show()
}

// `ifUpdatedAt` refuses the write if the task changed elsewhere meanwhile.
async function act(change) {
  for (const button of document.querySelectorAll('#focus button')) button.disabled = true
  try {
    await change()
    show()
  } catch (e) {
    await load().catch(() => {})
    say(e.code === 'conflict' ? 'This task changed elsewhere: here is the new one.' : e.message)
  } finally {
    for (const button of document.querySelectorAll('#focus button')) button.disabled = false
  }
}

const tick = (task, stepId, completed) =>
  act(async () => {
    // The whole list goes back: it replaces the previous one.
    const subtasks = task.subtasks.map((s) => (s.id === stepId ? { ...s, completed } : s))
    queue[0] = await api.updateTask(task.id, { subtasks, ifUpdatedAt: task.updatedAt })
  })

$('done').onclick = () =>
  act(async () => {
    const [task] = queue
    await api.updateTask(task.id, { completed: true, ifUpdatedAt: task.updatedAt })
    queue.shift()
  })

$('later').onclick = () =>
  act(async () => {
    await api.moveTask(queue[0].id, { columnId: 'tomorrow' })
    queue.shift()
  })

async function connect(url, token) {
  api = createKanbanApi({ baseUrl: url.replace(/\/+$/, ''), token, client: 'today-example/1.0' })
  try {
    await load()
    $('connect').hidden = true
  } catch (e) {
    $('connect').hidden = false
    say(e.message)
  }
}

$('connect').onsubmit = (event) => {
  event.preventDefault()
  const { url, token } = Object.fromEntries(new FormData(event.target))
  void connect(url, token)
}

// #url=…&token=… (the link the sandbox prints), removed from the address bar at once.
const given = new URLSearchParams(location.hash.slice(1))
history.replaceState(null, '', location.pathname)
if (given.get('token')) void connect(given.get('url') ?? '', given.get('token'))
else $('connect').hidden = false
