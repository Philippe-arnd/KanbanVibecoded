// Writes on their way to the server: a reload we trigger ourselves waits for them.
const pending = new Set()

// Asks for what is still held back (debounced edits, undoable deletions).
export const FLUSH_EVENT = 'app:flush'

export function trackWork(promise) {
  pending.add(promise)
  const forget = () => pending.delete(promise)
  promise.then(forget, forget)
  return promise
}

async function settle() {
  window.dispatchEvent(new Event(FLUSH_EVENT))
  do {
    await Promise.allSettled([...pending])
    // Let a finished write start the next one (an edit waiting for its task's id).
    await new Promise((resolve) => setTimeout(resolve))
  } while (pending.size > 0)
}

// Resolves once nothing is left, or after `maxMs` (a hanging network).
export const settleWork = (maxMs = 10_000) =>
  Promise.race([settle(), new Promise((resolve) => setTimeout(resolve, maxMs))])
