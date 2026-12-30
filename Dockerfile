# Build stage
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# OpenLens (public capture key, baked into the browser bundle at build time)
ARG VITE_OPENLENS_HOST
ARG VITE_OPENLENS_KEY
ARG SOURCE_COMMIT
# Where the source of this build is (AGPL section 13): set it if you changed the app
ARG VITE_SOURCE_URL
ENV VITE_SOURCE_URL=$VITE_SOURCE_URL
ENV VITE_OPENLENS_HOST=$VITE_OPENLENS_HOST
ENV VITE_OPENLENS_KEY=$VITE_OPENLENS_KEY
ENV SOURCE_COMMIT=$SOURCE_COMMIT
RUN npm run build
# Source maps: out of the served directory, with the release they belong to
# (the same 7 characters as __APP_RELEASE__); server/openlens.js uploads them.
RUN mkdir -p /app/sourcemaps \
  && find client/dist -name '*.map' -exec mv {} /app/sourcemaps/ \; \
  && printf '%.7s' "$SOURCE_COMMIT" > /app/sourcemaps/RELEASE

# Production stage
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
WORKDIR /app
# Express and better-auth production mode (auth rate limiting, no stack traces)
ENV NODE_ENV=production
# Upgrade base packages (Alpine fixes published after the base image). The
# health checks use BusyBox's built-in wget: GNU wget (apk add wget) carried
# unfixed CVEs (CVE-2026-58469..58472) for nothing.
RUN apk upgrade --no-cache
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
# npm/npx are only needed to install deps above, never at runtime (the CMD
# below runs node only). Removing them drops the
# base image's bundled npm and its own vulnerable transitive deps (tar,
# undici, ip-address, brace-expansion) from the final image entirely.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build /app/client/dist ./client/dist
COPY --from=build /app/sourcemaps ./sourcemaps
COPY server ./server
COPY docs/openapi.json ./docs/openapi.json
COPY scripts ./scripts
RUN chown -R appuser:appgroup /app
USER appuser
# Another port: SERVER_PORT, or the PORT that many platforms set
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD wget -q --spider "http://127.0.0.1:${SERVER_PORT:-${PORT:-3000}}/api/health" || exit 1
# Settings check → versioned migrations (server/drizzle) → RLS policies → re-encrypt old task
# values (server/crypto.js, no-op once done) → first account, if asked → server.
# Boot scripts run with OpenLens off (short-lived, nothing to report).
# --max-semi-space-size=2 (MB): V8 otherwise keeps a large young generation it does not need at
# this traffic, which was most of the memory of the process.
CMD ["sh", "-c", "export OPENLENS_DISABLED=1; node server/config-check.js && node server/db/migrate.js && node server/db/apply-rls.js && node server/db/encrypt-tasks.js && node scripts/seed-user.js && export OPENLENS_DISABLED=0 && exec node --max-semi-space-size=2 server/index.js"]
