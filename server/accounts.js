// Accounts made on the server, by whoever runs it: scripts/create-user.js
// (an instance without a mail server), the seed user and the sandbox.
// Deleting one is in account-deletion.js.
import { eq } from 'drizzle-orm'
import { auth } from './auth.js'
import { db } from './db/index.js'
import { account, user } from './db/schema.js'

export const MIN_PASSWORD = 8

/** An account whose email is taken as verified. Throws if the email is already used. */
export async function createAccount({ email, password, name }) {
  const address = email.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(address)) throw new Error('This is not an email address.')
  if (password.length < MIN_PASSWORD) {
    throw new Error(`The password needs at least ${MIN_PASSWORD} characters.`)
  }
  const { password: hasher } = await auth.$context
  const hash = await hasher.hash(password)
  return db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: user.id }).from(user).where(eq(user.email, address))
    if (taken) throw new Error('An account already exists with this email.')
    const now = new Date()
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
