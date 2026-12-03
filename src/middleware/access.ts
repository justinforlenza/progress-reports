import { createMiddleware } from 'hono/factory'
import { verifyWithJwks } from 'hono/utils/jwt/jwt'

// Rejects anything that didn't come through Cloudflare Access (e.g. a workers.dev URL).
// Not hono/jwk: Access sends a bare token (no "Bearer") and the audience comes from env.
// shortcut: JWKS is fetched on every request, fine for one user; cache the keys if traffic grows.
export const accessAuth = () =>
  createMiddleware<{ Bindings: Env }>(async (c, next) => {
    const token = c.req.header('Cf-Access-Jwt-Assertion')
    if (!token) return c.text('Forbidden', 403)
    try {
      await verifyWithJwks(token, {
        jwks_uri: `${c.env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`,
        allowedAlgorithms: ['RS256'],
        verification: { aud: c.env.ACCESS_AUD, iss: c.env.ACCESS_TEAM_DOMAIN },
      })
    } catch {
      return c.text('Forbidden', 403)
    }
    await next()
  })
