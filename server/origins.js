// The app is served from the same origin as its API, so only the Vite dev server is another one.
// Read at each request: tests change the settings after this file is loaded.
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173']

/** Whether a page of this origin is the app itself. No origin: not a page of another site. */
export const isAllowedOrigin = (origin) =>
  !origin ||
  (process.env.NODE_ENV !== 'production' && DEV_ORIGINS.includes(origin)) ||
  origin === process.env.BETTER_AUTH_URL ||
  origin === process.env.BETTER_AUTH_BASE_URL
