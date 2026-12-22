// Is a newer release online? An installed app can stay open for days without
// reloading. The entry script's name holds a hash of its content, release
// included (__APP_RELEASE__), so comparing the one this page runs with the one
// in the current index.html is enough: no version file to maintain.
const entryScript = (doc) =>
  doc.querySelector('script[type="module"][src]')?.getAttribute('src') || null

export async function isNewVersionOnline() {
  const running = entryScript(document)
  if (!running) return false
  try {
    const response = await fetch('/', { cache: 'no-store' })
    if (!response.ok) return false
    const online = entryScript(new DOMParser().parseFromString(await response.text(), 'text/html'))
    return !!online && online !== running
  } catch {
    return false // offline: asked again later
  }
}
