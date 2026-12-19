import { defineConfig } from 'vitest/config'

// Two projects: the Express API (node) and the React client (jsdom).
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'server',
          environment: 'node',
          include: ['server/tests/**/*.test.js'],
        },
      },
      {
        test: {
          name: 'client',
          environment: 'jsdom',
          include: ['client/src/**/*.test.{js,jsx}'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'json-summary'],
      include: ['server/**/*.js', 'client/src/**/*.{js,jsx}'],
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/*.test.*',
        '**/drizzle/**',
        'server/tests/**',
      ],
    },
  },
})
