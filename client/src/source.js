// AGPL-3.0, section 13: people who use a modified version over a network must be
// offered its source. If you change the app, set VITE_SOURCE_URL at build time to
// where your version's code is.
export const SOURCE_URL =
  import.meta.env.VITE_SOURCE_URL || 'https://github.com/Philippe-arnd/KanbanVibecoded'

// Facts about hosting and commitments hold for the maintainer's own instance only.
export const isHosted = (hostname = window.location.hostname) => hostname === 'kanban.philapps.com'
