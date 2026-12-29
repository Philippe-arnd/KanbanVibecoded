// "Delete my account": everything a person owns goes in one transaction, or
// nothing does. The tables come from the schema (whatever references "user"), so
// a new one is covered without a change here.
import { eq, getTableColumns, is } from 'drizzle-orm'
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core'
import { withRLS } from './db/index.js'
import * as schema from './db/schema.js'

/** [{ table, column }]: every column that references "user", as declared in the schema. */
export const userOwned = Object.values(schema)
  .filter((table) => is(table, PgTable))
  .flatMap((table) =>
    getTableConfig(table).foreignKeys.flatMap((key) => {
      const { columns, foreignTable } = key.reference()
      if (foreignTable !== schema.user) return []
      const column = Object.values(getTableColumns(table)).find((c) => c.name === columns[0].name)
      return [{ table, column }]
    })
  )

export function deleteEverythingOf(userId) {
  return withRLS(userId, async (tx) => {
    for (const { table, column } of userOwned) await tx.delete(table).where(eq(column, userId))
    // Pending password resets hold the user id as their value, without a reference
    await tx.delete(schema.verification).where(eq(schema.verification.value, userId))
    await tx.delete(schema.user).where(eq(schema.user.id, userId))
  })
}
