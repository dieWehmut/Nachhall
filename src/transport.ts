import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { callbackURL, publicIP } from './address.ts'
import type { Transport } from './types.ts'

const TIMEOUT_MS = 10_000
const MAX_BYTES = 8 * 1024

export function makeTransport(allowedHost: string): Transport {
  return async (url, body, headers) => {
    let target: URL
    try {
      target = callbackURL(url, allowedHost)
    } catch {
      throw new Error('Invalid callback URL')
    }
    if (target.protocol !== 'https:') throw new Error('Invalid callback URL')

    const hostname = target.hostname.replace(/^\[|\]$/g, '')
    const port = target.port ? Number(target.port) : 443
    const path = `${target.pathname}${target.search}`

    const outHeaders: Record<string, string> = {}
    for (const [name, value] of Object.entries(headers)) {
      const lower = name.toLowerCase()
      if (
        lower !== 'host' &&
        lower !== 'connection' &&
        lower !== 'content-length' &&
        lower !== 'transfer-encoding'
      ) {
        outHeaders[name] = value
      }
    }
    outHeaders.host = target.host
    outHeaders.connection = 'close'
    outHeaders['content-length'] = String(body.length)

    const controller = new AbortController()
    let activeRequest: ReturnType<typeof request> | undefined
    let activeResponse: { destroy(): void } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Request timed out'))
        controller.abort()
        activeRequest?.destroy()
        activeResponse?.destroy()
      }, TIMEOUT_MS)
    })

    const run = async (): Promise<{ status: number; body: string }> => {
      let addresses: { address: string; family: number }[]
      try {
        addresses = await lookup(hostname, { all: true })
      } catch {
        throw new Error(controller.signal.aborted ? 'Request timed out' : 'Lookup failed')
      }
      if (controller.signal.aborted) throw new Error('Request timed out')
      if (addresses.length === 0 || addresses.some(({ address }) => !publicIP(address))) {
        throw new Error('Blocked address')
      }
      const { address, family } = addresses[0]!

      return await new Promise<{ status: number; body: string }>((resolve, reject) => {
        let settled = false
        const fail = (message: string) => {
          if (settled) return
          settled = true
          activeResponse?.destroy()
          activeRequest?.destroy()
          reject(new Error(message))
        }

        let req: ReturnType<typeof request>
        try {
          req = request(
            {
              protocol: 'https:',
              hostname: address,
              family,
              port,
              path,
              method: 'POST',
              servername: hostname,
              headers: outHeaders,
              agent: false,
              signal: controller.signal,
            },
            (res) => {
              activeResponse = res
              res.on('aborted', () => fail('Request failed'))
              res.on('error', () => fail('Request failed'))
              res.on('close', () => {
                if (!res.complete) fail('Request failed')
              })

              const declared = res.headers['content-length']
              if (declared !== undefined && Number(declared) > MAX_BYTES) {
                fail('Response too large')
                return
              }

              const chunks: Buffer[] = []
              let size = 0
              res.on('data', (chunk: Buffer | string) => {
                if (settled) return
                const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
                size += data.length
                if (size > MAX_BYTES) {
                  fail('Response too large')
                  return
                }
                chunks.push(data)
              })
              res.on('end', () => {
                if (settled) return
                settled = true
                resolve({
                  status: res.statusCode ?? 0,
                  body: Buffer.concat(chunks, size).toString('utf8'),
                })
              })
            },
          )
        } catch {
          reject(new Error('Request failed'))
          return
        }

        activeRequest = req
        req.on('error', () => fail('Request failed'))
        try {
          req.end(body)
        } catch {
          fail('Request failed')
        }
      })
    }

    try {
      return await Promise.race([run(), timeout])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      controller.abort()
      activeResponse?.destroy()
      activeRequest?.destroy()
    }
  }
}
