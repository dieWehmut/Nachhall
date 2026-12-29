import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { sign, signingKey } from '../src/sign.ts'
import type { Delivery, Turn } from '../src/types.ts'

const rawSecret = Buffer.alloc(32, 5)
const secret = `whsec_${rawSecret.toString('base64')}`
const delivery: Delivery = { id: 'sub_7', url: 'https://example.invalid/hook', secret }
const hmac = (key: string, id: string, ts: number, body: Buffer) =>
  createHmac('sha256', Buffer.from(key.slice(6), 'base64'))
    .update(`${id}.${ts}.`)
    .update(body)
    .digest('base64')

test('signingKey returns raw bytes and checks canonical 24-64 byte secrets', () => {
  assert.deepEqual(signingKey(secret), rawSecret)
  assert.deepEqual(
    signingKey(`whsec_${Buffer.alloc(64, 8).toString('base64')}`),
    Buffer.alloc(64, 8),
  )
  assert.throws(() => signingKey(`whsec_${Buffer.alloc(23, 8).toString('base64')}`))
  assert.throws(() => signingKey(`whsec_${Buffer.alloc(65, 8).toString('base64')}`))
  const malformed = `whsec_${Buffer.alloc(24, 0xfb).toString('base64url')}`
  assert.throws(() => signingKey(malformed))
  const unpadded = `whsec_${Buffer.alloc(25, 8).toString('base64').slice(0, -1)}`
  assert.throws(() => signingKey(unpadded))
})

test('sign emits lower-case Standard Webhooks headers for exact body bytes', () => {
  const turns: Turn[] = [{ role: 'model', text: 'héllo' }]
  const body = Buffer.from(`${JSON.stringify({ turns })}\n`)
  const ts = 1_735_689_600
  assert.deepEqual(sign(delivery, 'evt_9', body, ts), {
    'content-type': 'application/json',
    'webhook-id': 'evt_9',
    'webhook-timestamp': String(ts),
    'webhook-signature': `v1,${hmac(secret, 'evt_9', ts, body)}`,
    'x-mcp-subscription-id': delivery.id,
  })
})

test('sign includes the previous key as a space-separated signature', () => {
  const previous = `whsec_${Buffer.alloc(32, 9).toString('base64')}`
  const body = Buffer.from('{}')
  const ts = 1_700_000_000
  const sigs = sign({ ...delivery, previous }, 'evt_rot', body, ts)['webhook-signature'].split(' ')
  assert.equal(sigs.length, 2)
  assert.deepEqual(
    new Set(sigs),
    new Set([
      `v1,${hmac(secret, 'evt_rot', ts, body)}`,
      `v1,${hmac(previous, 'evt_rot', ts, body)}`,
    ]),
  )
})

test('sign rejects oversized bodies and invalid ids or timestamps', () => {
  const body = Buffer.from('{}')
  assert.throws(() => sign(delivery, 'evt_ok', Buffer.alloc(256 * 1024 + 1), 1_700_000_000))
  assert.throws(() => sign({ ...delivery, id: '' }, 'evt_ok', body, 1_700_000_000))
  assert.throws(() => sign(delivery, '', body, 1_700_000_000))
  assert.throws(() => sign(delivery, 'evt_ok', body, -1))
  assert.throws(() => sign(delivery, 'evt_ok', body, 1.25))
})

test('sign rejects invalid current and previous keys', () => {
  const body = Buffer.from('{}')
  const bad = 'whsec_AAAA'
  assert.throws(() => sign({ ...delivery, secret: bad }, 'evt_ok', body, 1_700_000_000))
  assert.throws(() => sign({ ...delivery, previous: bad }, 'evt_ok', body, 1_700_000_000))
})
