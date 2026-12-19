// Shutdown state shared by the health check and the SIGTERM handler.
//
// On a rolling update Coolify stops the old container once the new one is
// healthy, but Traefik keeps routing to the old one until Docker reports it
// dead (plus a ~2 s refresh). A server that stops listening at SIGTERM drops
// those requests (502, or a hang). So on SIGTERM the server keeps serving for
// DRAIN_MS, then closes. /api/health stays 200 meanwhile: Traefik does not read
// it, and a 503 would show as downtime to uptime probes.
let draining = false

export const isDraining = () => draining

export function startDraining() {
  draining = true
}

// Coolify kills the container 30 s after SIGTERM: drain + close stay well under.
export const DRAIN_MS = Number(process.env.SHUTDOWN_DRAIN_MS ?? 10_000)
