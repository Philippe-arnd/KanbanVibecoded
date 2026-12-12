import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Release tag for OpenLens: the commit when Coolify provides it, else the build time.
const release =
  (process.env.SOURCE_COMMIT || '').slice(0, 7) || new Date().toISOString().slice(0, 16)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_RELEASE__: JSON.stringify(release) },
  // Source maps for OpenLens (errors show the original file and line). 'hidden'
  // leaves no sourceMappingURL in the bundles; the Dockerfile moves the maps out
  // of client/dist so they are never served, and the server uploads them at start.
  build: { sourcemap: 'hidden' },
  server: {
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
})
