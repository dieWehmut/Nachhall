import { createServer, type IncomingMessage } from 'node:http'
import { matches, type Auth } from './auth.ts'
import { createRPC } from './mcp.ts'
import type { Archive } from './store.ts'
import type { Transport } from './types.ts'

async function json(req: IncomingMessage, max: number) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw Error('type')
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > max) throw Error('oversize')
    chunks.push(c)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
}

export function createService(
  store: Archive,
  account: string,
  ingestKey: string,
  remote?: { auth: Auth; host: string; send: Transport },
) {
  const rpc = remote && createRPC(store, account, remote.host, remote.send)
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const reply = (code: number, data?: unknown) => {
      res.writeHead(code, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(data === undefined ? '' : JSON.stringify(data))
    }
    const auth = req.headers.authorization ?? ''
    const path = req.url
    try {
      if (path === '/capture' || path === '/status') {
        if (
          !/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? '') ||
          (req.headers.origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin))
        )
          return reply(403)
        if (!matches(auth, ingestKey)) return reply(401)
        if (path === '/status' && req.method === 'GET') return reply(200, store.status(account))
        if (path !== '/capture' || req.method !== 'POST') return reply(405)
        const data = await json(req, 8 * 1024 * 1024)
        if (data?.snapshot?.account !== account) return reply(403)
        if (data.expected !== undefined && !Number.isSafeInteger(data.expected)) return reply(400)
        return reply(200, store.capture(data.snapshot, 'page', data.expected))
      }
      if (!remote || !rpc || req.headers.origin) return reply(404)
      const { metadata } = remote.auth
      if (
        metadata &&
        req.method === 'GET' &&
        [
          '/.well-known/oauth-protected-resource',
          '/.well-known/oauth-protected-resource/mcp',
        ].includes(path ?? '')
      )
        return reply(200, metadata)
      if (path !== '/mcp') return reply(404)
      if (req.method !== 'POST') return reply(405)
      const owner = await remote.auth.check(auth)
      if (!owner) {
        if (metadata)
          res.setHeader(
            'WWW-Authenticate',
            'Bearer resource_metadata="' +
              new URL(metadata.resource).origin +
              '/.well-known/oauth-protected-resource", scope="nachhall.read"',
          )
        return reply(401)
      }
      let message
      try {
        message = await json(req, 65536)
      } catch {
        return reply(400, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        })
      }
      const result = await rpc(message, owner)
      if (!result) return reply(202)
      reply(200, result)
    } catch (err) {
      if (!res.headersSent) {
        if (err instanceof Error && ['stale_revision', 'partial_view'].includes(err.message))
          return reply(409, { error: err.message })
        reply(400, { error: 'invalid_request' })
      }
    }
  })
}
