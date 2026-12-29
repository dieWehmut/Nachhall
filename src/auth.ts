import { createRemoteJWKSet, jwtVerify } from 'jose'
import { timingSafeEqual } from 'node:crypto'
export type Auth = {
  check: (header: string) => Promise<string | null>
  metadata?: { resource: string; authorization_servers: string[]; scopes_supported: string[] }
}
export function matches(header: string, token: string) {
  if (!token || token.length < 32) return false
  const a = Buffer.from(header),
    b = Buffer.from('Bearer ' + token)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function oauth(origin: string, issuer: string, jwks: string, subject: string): Auth {
  const urls = [origin, issuer, jwks].map((s) => new URL(s))
  if (
    !subject ||
    urls[0].origin !== origin ||
    urls.some((u) => u.protocol !== 'https:' || u.username || u.password || u.hash)
  )
    throw Error('bad_oauth_config')
  const resource = origin + '/mcp'
  const keys = createRemoteJWKSet(urls[2], { timeoutDuration: 5000 })
  return {
    metadata: { resource, authorization_servers: [issuer], scopes_supported: ['nachhall.read'] },
    async check(header: string) {
      if (!header.startsWith('Bearer ')) return null
      try {
        const { payload } = await jwtVerify(header.slice(7), keys, {
          issuer,
          audience: resource,
          subject,
          requiredClaims: ['exp', 'iat'],
          algorithms: ['RS256', 'ES256', 'EdDSA'],
        })
        if (
          typeof payload.scope !== 'string' ||
          !payload.scope.split(' ').includes('nachhall.read')
        )
          return null
        return JSON.stringify([issuer, subject, resource])
      } catch {
        return null
      }
    },
  }
}
