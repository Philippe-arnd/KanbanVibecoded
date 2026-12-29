// Daily clean-up: what has been in the trash, or in the activity log, too long.
import { and, eq, lt } from 'drizzle-orm'
import { db, withRLS } from './db/index.js'
import { activity, tasks, user } from './db/schema.js'
import { purgeOAuth } from './oauth.js'

export const TRASH_DAYS = 30
export const ACTIVITY_DAYS = 90
const DAY = 24 * 60 * 60 * 1000

const daysAgo = (days) => new Date(Date.now() - days * DAY)

/** User by user, through RLS like everything else. */
export async function purge() {
  const users = await db.select({ id: user.id }).from(user)
  for (const { id } of users) {
    await withRLS(id, async (tx) => {
      await tx
        .delete(tasks)
        .where(and(eq(tasks.userId, id), lt(tasks.deletedAt, daysAgo(TRASH_DAYS))))
      await tx
        .delete(activity)
        .where(and(eq(activity.userId, id), lt(activity.at, daysAgo(ACTIVITY_DAYS))))
    })
  }
  await purgeOAuth()
}

/** At start, then every day. Failures are logged and retried the next day. */
export function schedulePurge() {
  const run = () => purge().catch((e) => console.error('[purge]', e.cause?.message ?? e.message))
  setTimeout(run, 60_000).unref()
  setInterval(run, DAY).unref()
}
