// Goes through the built app in a real browser, with the security headers of
// production: signing in, adding, completing, editing, moving and deleting
// tasks, the settings windows. Each step is checked on the server, not only on
// the screen. Fails on anything the browser refuses and on any page error.
// Needs, as in .github/workflows/ci.yml: Playwright, and the client built with
// VITE_OPENLENS_HOST=http://localhost:4710 and VITE_OPENLENS_KEY=check.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const { AxeBuilder } = require('@axe-core/playwright')
const PORT = 4700
const STATS_PORT = 4710
const app = `http://localhost:${PORT}`
const stats = `http://localhost:${STATS_PORT}`
const problems = []

/** The colours of a contrast problem, to fix it without opening the browser. */
const contrast = ({ any }) => {
  const { fgColor, bgColor, contrastRatio } = any[0]?.data ?? {}
  return contrastRatio ? ` ${fgColor} on ${bgColor}: ${contrastRatio}` : ''
}

// Stands for OpenLens: a script from another address, which sends something back there.
let statsReceived = 0
const statsServer = createServer((request, response) => {
  if (request.method === 'POST') statsReceived += 1
  response.writeHead(200, {
    'Content-Type': 'application/javascript',
    'Access-Control-Allow-Origin': '*',
  })
  response.end(
    request.url === '/c.js'
      ? `window.openlens = new Proxy({}, { get: () => () => {} }); fetch('${stats}/capture', { method: 'POST', body: 'x' })`
      : ''
  )
}).listen(STATS_PORT)

const sandbox = spawn(process.execPath, ['scripts/sandbox.js'], {
  cwd: path.join(import.meta.dirname, '..'),
  env: { PATH: process.env.PATH, SANDBOX_PORT: String(PORT), SANDBOX_OPENLENS_HOST: stats },
})
let output = ''
for (const stream of [sandbox.stdout, sandbox.stderr]) stream.on('data', (d) => (output += d))

async function until(what, test, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    const result = await test()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Not seen after ${seconds} s: ${what}`)
}

const step = (name) => console.log(`- ${name}`)
let browser
try {
  const found = await until(
    'the sandbox',
    () => {
      const password = /Sign in\s+\S+ \/ (\w+)/.exec(output)?.[1]
      const token = /Read token\s+(\S+)/.exec(output)?.[1]
      return token && { password, token }
    },
    60
  )
  // What the server holds, asked with a token: not what the page believes.
  const onServer = async (title) => {
    const answer = await fetch(`${app}/api/v1/tasks?limit=100`, {
      headers: { Authorization: `Bearer ${found.token}` },
    })
    return (await answer.json()).items.find((t) => t.title === title)
  }

  browser = await chromium.launch()
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
  })
  context.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(`refused: ${message.text()}`)
  })
  context.on('weberror', (error) => problems.push(`page error: ${error.error()}`))
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)

  // What a screen reader or poor eyesight would trip on (WCAG 2.1 AA, as far as a program can
  // tell): buttons without a name, text too pale, fields without a label.
  const seen = new Set()
  const accessible = async (screen) => {
    await page.waitForTimeout(700) // the end of the animations: a fading text is pale
    const { violations } = await new AxeBuilder({ page })
      .exclude('.animate-bounce-in') // the assistant's bubble, which comes and goes by itself
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    for (const { id, help, nodes } of violations)
      for (const node of nodes) {
        const where = `${id} ${node.html}`
        if (seen.has(where)) continue // the same thing on every screen
        seen.add(where)
        problems.push(
          `accessibility, ${screen}: ${help} (${id}): ${node.html.slice(0, 200)}${contrast(node)}`
        )
      }
  }

  step('pages without an account')
  for (const route of ['/', '/privacy']) {
    await page.goto(app + route)
    await page.locator('h1').first().waitFor()
    await accessible(route)
  }

  step('sign in')
  const policy = (await page.goto(`${app}/login`)).headers()['content-security-policy']
  if (!policy?.includes('script-src')) throw new Error(`No script policy: ${policy}`)
  await accessible('sign in')
  await page.locator('input[type=email]').fill('sandbox@example.com')
  await page.locator('input[type=password]').fill(found.password)
  await page.locator('input[type=password]').press('Enter')
  const card = (title) => page.locator('[data-feature="move-task"]').filter({ hasText: title })
  await card('Prepare the demo').waitFor()
  await accessible('board')

  step('add')
  await page.getByLabel('New task').fill('Checked by a browser')
  await page.getByLabel('Add task').click()
  await until('the new task on the server', () => onServer('Checked by a browser'))

  step('edit')
  await card('Checked by a browser').getByTitle('Click to view details').click()
  await page.getByLabel('Task title').fill('Edited by a browser')
  await page.getByLabel('New subtask').fill('one step')
  await page.getByLabel('Add subtask').click()
  await accessible('task')
  await page.getByRole('dialog').getByLabel('Close').click()
  await until(
    'the edit on the server',
    async () => (await onServer('Edited by a browser'))?.subtasks[0]?.title === 'one step'
  )

  step('move to another column')
  const from = await card('Edited by a browser').boundingBox()
  const to = await card('Review the pull request').boundingBox()
  await page.mouse.move(from.x + from.width - 6, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 })
  await page.mouse.up()
  await until(
    'the move on the server',
    async () => (await onServer('Edited by a browser')).columnId === 'tomorrow'
  )

  step('complete')
  await card('Edited by a browser').getByLabel('Complete task').click()
  await until(
    'the completion on the server',
    async () => (await onServer('Edited by a browser')).completed
  )

  step('delete, undo, delete')
  const done = page.getByLabel('Delete task')
  const row = () => page.locator('div.group').filter({ hasText: 'Edited by a browser' })
  await row().locator(done).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await row().locator(done).click()
  await row().waitFor({ state: 'detached' })
  await until('the deletion on the server', async () => !(await onServer('Edited by a browser')))

  step('settings windows')
  await page.getByLabel('Settings').click()
  await page.getByRole('menuitem', { name: 'Source code' }).waitFor()
  await accessible('settings menu')
  // On a phone, the whole menu is on the screen.
  const wide = page.viewportSize()
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const box = await page.getByRole('menu').boundingBox()
    if (box.x < 0 || box.x + box.width > width)
      throw new Error(`Settings menu cut at ${width} px: from ${box.x} to ${box.x + box.width}`)
  }
  await page.setViewportSize(wide)
  await page.keyboard.press('Escape')
  for (const name of ['Password', 'Trash and activity', 'Your data', 'API tokens']) {
    await page.getByLabel('Settings').click()
    await page.getByRole('menuitem', { name }).click()
    // The password form is a page of its own over the board, the others are windows.
    if (name === 'Password') await page.locator('input[type=password]').first().waitFor()
    else await page.getByRole('dialog', { name }).waitFor()
    await accessible(name)
    await page.reload()
  }

  step('the other board, after a reload')
  await page.reload()
  await page.getByRole('button', { name: 'Personal' }).click()
  await card('Call the dentist').waitFor()
  await accessible('personal board')

  step('statistics')
  await until('what the statistics script sends', () => statsReceived)
  if (problems.length) throw new Error([...new Set(problems)].join('\n'))
  console.log('Browser check: OK')
} catch (error) {
  console.error(`Browser check: FAILED\n${error.stack}\n${[...new Set(problems)].join('\n')}`)
  process.exitCode = 1
} finally {
  await browser?.close()
  statsServer.close()
  sandbox.kill()
}
