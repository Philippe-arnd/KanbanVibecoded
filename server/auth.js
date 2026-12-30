import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { apiKey } from '@better-auth/api-key'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { db } from './db/index.js'
import { deleteEverythingOf } from './account-deletion.js'
import { OAUTH_DISABLED_PATHS, oauthPlugins } from './oauth-config.js'
import { createTransport } from 'nodemailer'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config()

const transporter = createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  },
})

const baseURL = process.env.BETTER_AUTH_URL || process.env.BETTER_AUTH_BASE_URL
// Default sender: this instance's own domain
const FROM =
  process.env.EMAIL_FROM ||
  `Kanban <noreply@${URL.canParse(baseURL) ? new URL(baseURL).hostname : 'localhost'}>`

// Templates are read once at start, not on every email.
const template = (name) => fs.readFileSync(path.join(__dirname, 'db', name), 'utf-8')
const TEMPLATES = {
  reset: template('reset_password.html'),
  confirm: template('confirm_signup.html'),
}

// The link goes into an HTML attribute: escape it.
const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function sendLinkEmail({ to, subject, text, html, url }) {
  if (!process.env.SMTP_HOST) {
    console.warn(`"${subject}" not sent: no SMTP_HOST. Use scripts/create-user.js instead.`)
    return
  }
  try {
    await transporter.sendMail({
      from: FROM,
      to,
      subject,
      text: `${text} ${url}`,
      html: html.replace(/{{ \.ConfirmationURL }}/g, escapeHtml(url)),
    })
  } catch (e) {
    console.error(`Failed to send "${subject}" email`, e)
  }
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
  }),
  baseURL,
  plugins: [
    // Personal access tokens. Never set enableSessionForAPIKeys: a token must
    // not act as a session, or it could reach /api/auth and create tokens.
    apiKey({
      defaultPrefix: 'kbn_',
      rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 300 },
    }),
    // "Connect an application": claude.ai and other MCP clients
    ...oauthPlugins(baseURL),
  ],
  // Tokens are managed by /api/v1/tokens only, which sets their permissions.
  disabledPaths: [
    ...['create', 'get', 'list', 'update', 'delete'].map((p) => `/api-key/${p}`),
    '/delete-user/callback', // deletion by an emailed link: not used
    ...OAUTH_DISABLED_PATHS,
  ],
  user: {
    deleteUser: {
      enabled: true,
      // Everything goes here, the user row included, in one transaction: better-auth
      // then finds nothing left. If it throws, nothing was deleted.
      beforeDelete: ({ id }) => deleteEverythingOf(id),
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Without one, better-auth accepts any session less than a day old.
      if (ctx.path === '/delete-user' && !ctx.body?.password) {
        throw new APIError('BAD_REQUEST', { message: 'Your password is required.' })
      }
      // better-auth leaves the other devices signed in unless the request asks otherwise.
      // Decided here, so that it does not depend on the page that sends it.
      if (ctx.path === '/change-password') {
        return { context: { body: { ...ctx.body, revokeOtherSessions: true } } }
      }
    }),
  },
  // The default, except under tests, where better-auth turns it off
  advanced: { disableOriginCheck: false },
  session: {
    // The session is kept in a signed cookie for 5 minutes, so the task API
    // checks it without a database round trip on every request. A session
    // revoked elsewhere stays usable here for at most that long.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  // On in production (NODE_ENV=production, set by the Dockerfile) by default;
  // stated here so it does not depend on that. Stricter limits on sign-in and
  // email-sending endpoints come from better-auth's built-in special rules.
  rateLimit: {
    enabled: process.env.NODE_ENV === 'production',
    // It checks the password, like sign-in
    customRules: { '/delete-user': { window: 10, max: 3 } },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 8,
    // So does changing it: see the hook above.
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url }) {
      // Not awaited: the response time would otherwise tell whether the email exists.
      void sendLinkEmail({
        to: user.email,
        subject: 'Password Reset',
        text: 'Reset your password by clicking this link:',
        html: TEMPLATES.reset,
        url,
      })
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    async sendVerificationEmail({ user, url }) {
      void sendLinkEmail({
        to: user.email,
        subject: 'Confirm your registration',
        text: 'Please confirm your email by clicking this link:',
        html: TEMPLATES.confirm,
        url,
      })
    },
  },
})
