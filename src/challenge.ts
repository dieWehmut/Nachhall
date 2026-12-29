import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { sign } from './sign.ts'
import type { Delivery, Transport } from './types.ts'

const TIMEOUT_MS = 10_000

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export async function verify(delivery: Delivery, send: Transport): Promise<void> {
  const timeout = new Error('timeout')
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const challenge = randomBytes(32).toString('base64url')
    const body = Buffer.from(JSON.stringify({ type: 'verification', challenge }))
    const id = `msg_verification_${randomUUID()}`
    const headers = sign(delivery, id, body, Math.floor(Date.now() / 1000))

    const response = await Promise.race([
      send(delivery.url, body, headers),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(timeout), TIMEOUT_MS)
      }),
    ])

    if (response.status < 200 || response.status >= 300) throw new Error('challenge_failed')

    const parsed: unknown = JSON.parse(response.body)
    const echoed =
      typeof parsed === 'object' && parsed !== null && 'challenge' in parsed
        ? (parsed as { challenge?: unknown }).challenge
        : undefined

    if (typeof echoed !== 'string' || !constantTimeEqual(echoed, challenge)) {
      throw new Error('challenge_failed')
    }
  } catch (error) {
    if (error === timeout) throw error
    throw new Error('challenge_failed')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
