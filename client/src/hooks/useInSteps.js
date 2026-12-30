import { startTransition, useEffect, useState } from 'react'

// Enough to fill a tall screen. Also the margin kept afterwards, so that a task
// added by hand is there at once.
export const FIRST_STEP = 20

/**
 * The start of a long list, then all of it: drawing a thousand cards takes a
 * phone a second, during which nothing would show. The rest is drawn right
 * after, without holding up a tap.
 */
export function useInSteps(list) {
  const [drawn, setDrawn] = useState(FIRST_STEP)
  useEffect(() => {
    if (list.length > drawn) startTransition(() => setDrawn(list.length + FIRST_STEP))
  }, [list.length, drawn])
  return list.length > drawn ? list.slice(0, drawn) : list
}
