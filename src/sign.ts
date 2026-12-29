import { createHmac } from 'node:crypto'
import type { Delivery } from './types.ts'

const PREFIX = 'whsec_'
const MAX_BODY_BYTES = 256 * 1024
const ID_PATTERN = /^[\x21-\x7e]{1,256}$/

export function signingKey(secret: string): Buffer {
  if (typeof secret !== 'string' || !secret.startsWith(PREFIX)) {
    throw new Error('invalid signing key')
  }
  const encoded = secret.slice(PREFIX.length)
  const key = Buffer.from(encoded, 'base64')
  if (key.length < 24 || key.length > 64 || key.toString('base64') !== encoded) {
    throw new Error('invalid signing key')
  }
  return key
}

function validateId(value: string, label: string): void {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new Error(`invalid ${label}`)
  }
}

function signature(key: Buffer, eventId: string, timestamp: string, body: Buffer): string {
  const mac = createHmac('sha256', key)
  mac.update(`${eventId}.${timestamp}.`, 'utf8')
  mac.update(body)
  return `v1,${mac.digest('base64')}`
}

export function sign(
  d: Delivery,
  eventId: string,
  body: Buffer,
  unixSeconds: number,
): Record<string, string> {
  validateId(d.id, 'subscription id')
  validateId(eventId, 'event id')
  if (!Number.isSafeInteger(unixSeconds) || unixSeconds <= 0) {
    throw new Error('invalid timestamp')
  }
  if (body.length > MAX_BODY_BYTES) {
    throw new Error('payload too large')
  }

  const key = signingKey(d.secret)
  const timestamp = String(unixSeconds)
  let signatures = signature(key, eventId, timestamp, body)
  if (d.previous !== undefined) {
    signatures += ` ${signature(signingKey(d.previous), eventId, timestamp, body)}`
  }

  return {
    'content-type': 'application/json',
    'webhook-id': eventId,
    'webhook-timestamp': timestamp,
    'webhook-signature': signatures,
    'x-mcp-subscription-id': d.id,
  }
}
