import { auth } from './auth.js'
import { lensCapture } from './openlens.js'

/** Requires a signed-in browser session: sets req.user, or answers 401. */
export async function getSession(req, res, next) {
  try {
    const session = await auth.api.getSession({ headers: req.headers })
    if (!session) return res.status(401).json({ error: 'Unauthorized' })
    req.user = session.user
    next()
  } catch (e) {
    console.error('Session check error', e)
    lensCapture(e, req)
    res.status(500).json({ error: 'Internal Server Error' })
  }
}
