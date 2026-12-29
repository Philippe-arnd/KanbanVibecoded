import {
  pgTable,
  text,
  boolean,
  timestamp,
  jsonb,
  bigserial,
  doublePrecision,
  index,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull(),
  image: text('image'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
})

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [index('session_user_id_idx').on(t.userId)]
)

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    // better-auth 1.7 scopes account identity by issuer (see 1-7-upgrade-guide).
    // This app only uses the email/password ("credential") provider, whose
    // synthetic issuer is always "local:credential" — safe as both the
    // default for existing rows and the value for new ones.
    issuer: text('issuer').notNull().default('local:credential'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (t) => [index('account_user_id_idx').on(t.userId)]
)

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)]
)

export const tasks = pgTable(
  'tasks',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    // Stable identity, kept across instances by export and import: `id` is a
    // sequence, so task 12 here and task 12 elsewhere are different tasks.
    uid: uuid('uid').notNull().defaultRandom(),
    title: text('title').notNull(),
    columnId: text('columnId').notNull().default('today'),
    completed: boolean('completed').default(false),
    type: text('type').default('pro'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    subtasks: jsonb('subtasks').default([]),
    position: doublePrecision('position').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (t) => [
    // GET /api/tasks: one user's tasks in board order
    index('tasks_user_id_position_idx').on(t.userId, t.position),
    // Per user, not global: two accounts of one instance may import the same file.
    uniqueIndex('tasks_user_id_uid_idx').on(t.userId, t.uid),
  ]
)
