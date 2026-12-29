// Accounts made on the server, by whoever runs it: scripts/create-user.js
// (an instance without a mail server), the seed user and the sandbox.
// Deleting one is in account-deletion.js.
import { and, eq } from 'drizzle-orm'
import { auth } from './auth.js'
import { db } from './db/index.js'
import { account, session, user } from './db/schema.js'

const MIN_PASSWORD = 8

export class AccountExists extends Error {
  constructor() {
    super('An account already exists with this email.')
  }
}

const normal = (email) => email.trim().toLowerCase()

async function hashOf(password) {
  if (password.length < MIN_PASSWORD) {
    throw new Error(`The password needs at least ${MIN_PASSWORD} characters.`)
  }
  const { password: hasher } = await auth.$context
  return hasher.hash(password)
}

const find = async (tx, email) =>
  (
    await tx
      .select()
      .from(user)
      .where(eq(user.email, normal(email)))
  )[0]

async function replacePassword(tx, userId, password) {
  await tx
    .update(account)
    .set({ password, updatedAt: new Date() })
    .where(and(eq(account.userId, userId), eq(account.providerId, 'credential')))
  await tx.delete(session).where(eq(session.userId, userId))
}

/**
 * An account whose email is taken as verified. Someone who signed up but never
 * got the email (no mail server) is verified and gets this password.
 */
export async function createAccount({ email, password, name }) {
  const address = normal(email)
  if (!/^\S+@\S+\.\S+$/.test(address)) throw new Error('This is not an email address.')
  const hash = await hashOf(password)
  return db.transaction(async (tx) => {
    const existing = await find(tx, address)
    if (existing?.emailVerified) throw new AccountExists()
    const now = new Date()
    if (existing) {
      await tx
        .update(user)
        .set({ emailVerified: true, updatedAt: now })
        .where(eq(user.id, existing.id))
      await replacePassword(tx, existing.id, hash)
      return { id: existing.id, email: address }
    }
    const id = crypto.randomUUID()
    await tx.insert(user).values({
      id,
      email: address,
      name: name || address.split('@')[0],
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await tx.insert(account).values({
      id: crypto.randomUUID(),
      accountId: id,
      providerId: 'credential',
      userId: id,
      password: hash,
      createdAt: now,
      updatedAt: now,
    })
    return { id, email: address }
  })
}

/** A new password for an existing account, signed out everywhere. */
export async function setPassword({ email, password }) {
  const hash = await hashOf(password)
  await db.transaction(async (tx) => {
    const existing = await find(tx, email)
    if (!existing) throw new Error('No account with this email.')
    await replacePassword(tx, existing.id, hash)
  })
}
