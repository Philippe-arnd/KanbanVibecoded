import { defineConfig } from 'drizzle-kit'
import dotenv from 'dotenv'

dotenv.config()

// An empty ADMIN_DATABASE_URL counts as unset
const databaseUrl =
  process.env.ADMIN_DATABASE_URL && process.env.ADMIN_DATABASE_URL.trim() !== ''
    ? process.env.ADMIN_DATABASE_URL
    : process.env.DATABASE_URL

export default defineConfig({
  schema: './server/db/schema.js',
  out: './server/drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: databaseUrl,
  },
})
