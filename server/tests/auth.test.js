import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted() creates values that are hoisted alongside vi.mock calls,
// making them accessible inside mock factories (unlike plain const/let).
const { mockAuthConfig, mockSendMail, mockReadFileSync } = vi.hoisted(() => ({
  mockAuthConfig: { value: null },
  mockSendMail: vi.fn(),
  // Templates are read once, when auth.js loads.
  mockReadFileSync: vi.fn((file) =>
    String(file).includes('reset_password')
      ? 'Click here: {{ .ConfirmationURL }} — <a href="{{ .ConfirmationURL }}">reset</a>'
      : 'Confirm at: {{ .ConfirmationURL }}'
  ),
}))

vi.mock('better-auth', () => ({
  betterAuth: (config) => {
    mockAuthConfig.value = config
    return { api: { getSession: vi.fn() } }
  },
}))

vi.mock('better-auth/adapters/drizzle', () => ({
  drizzleAdapter: vi.fn(() => ({})),
}))

vi.mock('nodemailer', () => ({
  createTransport: vi.fn(() => ({ sendMail: mockSendMail })),
}))

vi.mock('fs', () => ({
  default: { readFileSync: mockReadFileSync },
}))

vi.mock('../db/index.js', () => ({
  db: {},
  adminDb: null,
  withRLS: vi.fn(),
}))

// Import after mocks are declared (vi.mock is hoisted so mocks are ready first)
import { auth } from '../auth.js'

describe('Auth module', () => {
  beforeEach(() => {
    vi.stubEnv('SMTP_HOST', 'smtp.example.com')
  })

  it('sends nothing without a mail server, and says so', async () => {
    vi.stubEnv('SMTP_HOST', '')
    mockSendMail.mockClear()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const user = { email: 'a@example.com' }
    await mockAuthConfig.value.emailVerification.sendVerificationEmail({ user, url: 'http://x' })
    expect(mockSendMail).not.toHaveBeenCalled()
    expect(warn.mock.calls[0][0]).toMatch(/create-user/)
    warn.mockRestore()
  })

  it('signs emails with the address of the instance, never ours', async () => {
    vi.stubEnv('EMAIL_FROM', '')
    vi.stubEnv('BETTER_AUTH_URL', 'https://kanban.example.org')
    vi.resetModules()
    await import('../auth.js')
    mockSendMail.mockClear().mockResolvedValue({})
    const user = { email: 'a@example.com' }
    await mockAuthConfig.value.emailVerification.sendVerificationEmail({ user, url: 'http://x' })
    expect(mockSendMail.mock.calls[0][0].from).toBe('Kanban <noreply@kanban.example.org>')
    vi.unstubAllEnvs()
    vi.stubEnv('SMTP_HOST', 'smtp.example.com')
  })

  it('exports an auth object', () => {
    expect(auth).toBeDefined()
  })

  it('uses BETTER_AUTH_BASE_URL as baseURL fallback when BETTER_AUTH_URL is not set', async () => {
    // Cover the false branch of `process.env.BETTER_AUTH_URL || process.env.BETTER_AUTH_BASE_URL`
    // by re-initializing the module with BETTER_AUTH_URL unset.
    vi.stubEnv('BETTER_AUTH_URL', '')
    vi.stubEnv('BETTER_AUTH_BASE_URL', 'http://base.example.com')
    vi.resetModules()

    await import('../auth.js')

    expect(mockAuthConfig.value.baseURL).toBe('http://base.example.com')

    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('calls betterAuth with expected config shape', () => {
    const config = mockAuthConfig.value
    expect(config).not.toBeNull()
    expect(config.emailAndPassword).toBeDefined()
    expect(config.emailAndPassword.enabled).toBe(true)
    expect(config.emailAndPassword.requireEmailVerification).toBe(true)
    expect(config.emailVerification).toBeDefined()
    expect(config.emailVerification.sendOnSignUp).toBe(true)
  })

  it('caches sessions in a cookie and enables rate limiting in production only', () => {
    const config = mockAuthConfig.value
    expect(config.session.cookieCache).toEqual({ enabled: true, maxAge: 300 })
    expect(config.rateLimit.enabled).toBe(false) // NODE_ENV=test
    expect(config.emailAndPassword.minPasswordLength).toBe(8)
  })

  describe('sendResetPassword callback', () => {
    beforeEach(() => {
      mockSendMail.mockReset()
    })

    it('sends the reset email with every placeholder replaced', async () => {
      mockSendMail.mockResolvedValue({ messageId: 'msg-001' })
      const { sendResetPassword } = mockAuthConfig.value.emailAndPassword

      await sendResetPassword({
        user: { email: 'user@example.com' },
        url: 'https://app.example.com/reset?token=abc123',
      })

      await vi.waitFor(() => expect(mockSendMail).toHaveBeenCalledTimes(1))
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@example.com',
          subject: 'Password Reset',
          html: 'Click here: https://app.example.com/reset?token=abc123 — <a href="https://app.example.com/reset?token=abc123">reset</a>',
          text: expect.stringContaining('https://app.example.com/reset?token=abc123'),
        })
      )
    })

    it('escapes the link for HTML', async () => {
      mockSendMail.mockResolvedValue({})
      const { sendResetPassword } = mockAuthConfig.value.emailAndPassword

      await sendResetPassword({ user: { email: 'u@e.com' }, url: 'https://x.com/?a=1&b="2"' })

      await vi.waitFor(() => expect(mockSendMail).toHaveBeenCalledTimes(1))
      expect(mockSendMail.mock.calls[0][0].html).toContain(
        'href="https://x.com/?a=1&amp;b=&quot;2&quot;"'
      )
    })

    it('does not wait for SMTP, and swallows its errors', async () => {
      let rejectSend
      mockSendMail.mockReturnValue(new Promise((_, reject) => (rejectSend = reject)))
      const { sendResetPassword } = mockAuthConfig.value.emailAndPassword

      await expect(
        sendResetPassword({ user: { email: 'u@e.com' }, url: 'https://x.com' })
      ).resolves.toBeUndefined()
      rejectSend(new Error('SMTP connection refused'))
    })
  })

  describe('sendVerificationEmail callback', () => {
    beforeEach(() => {
      mockSendMail.mockReset()
    })

    it('sends the verification email', async () => {
      mockSendMail.mockResolvedValue({ messageId: 'msg-002' })
      const { sendVerificationEmail } = mockAuthConfig.value.emailVerification

      await sendVerificationEmail({
        user: { email: 'newuser@example.com' },
        url: 'https://app.example.com/verify?token=xyz789',
      })

      await vi.waitFor(() => expect(mockSendMail).toHaveBeenCalledTimes(1))
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'newuser@example.com',
          subject: 'Confirm your registration',
          html: 'Confirm at: https://app.example.com/verify?token=xyz789',
          text: expect.stringContaining('https://app.example.com/verify?token=xyz789'),
        })
      )
    })

    it('swallows SMTP errors', async () => {
      mockSendMail.mockRejectedValue(new Error('SMTP timeout'))
      const { sendVerificationEmail } = mockAuthConfig.value.emailVerification

      await expect(
        sendVerificationEmail({ user: { email: 'u@e.com' }, url: 'https://x.com' })
      ).resolves.toBeUndefined()
    })
  })
})
