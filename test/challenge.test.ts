import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import type { Buffer } from 'node:buffer'
import { test } from 'node:test'
import { verify } from '../src/challenge.ts'
import { sign } from '../src/sign.ts'
import type { Delivery, Transport } from '../src/types.ts'
const delivery: Delivery = {
  id: 'del_1',
  url: 'https://example.test/hook',
  secret: 'whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
}
const header = (h: Record<string, string>, n: string) =>
  Object.entries(h).find(([k]) => k.toLowerCase() === n)?.[1]
const rejectsWith = async (send: Transport, message: string): Promise<void> => {
  try {
    await verify(delivery, send)
  } catch (error) {
    assert.ok(error instanceof Error)
    assert.equal(error.constructor, Error)
    assert.equal(error.message, message)
    return
  }
  assert.fail(`expected ${message}`)
}
test('sends signed unique challenges and accepts a 2xx JSON echo', async () => {
  const sent: { url: string; body: Buffer; headers: Record<string, string> }[] = []
  const send: Transport = async (url, body, headers) => {
    sent.push({ url, body, headers })
    return {
      status: 201,
      body: JSON.stringify({ challenge: JSON.parse(body.toString()).challenge }),
    }
  }
  await verify(delivery, send)
  await verify(delivery, send)
  assert.equal(sent.length, 2)
  for (const r of sent) {
    assert.equal(r.url, delivery.url)
    const p = JSON.parse(r.body.toString()) as { type?: unknown; challenge?: unknown }
    assert.equal(p.type, 'verification')
    assert.match(String(p.challenge), /^[A-Za-z0-9_-]{43}$/)
    const id = header(r.headers, 'webhook-id') ?? ''
    const ts = header(r.headers, 'webhook-timestamp') ?? ''
    assert.match(
      id,
      /^msg_verification_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
    assert.match(ts, /^\d+$/)
    assert.ok(Math.abs(Number(ts) - Math.floor(Date.now() / 1000)) <= 5)
    for (const [name, value] of Object.entries(sign(delivery, id, r.body, Number(ts))))
      assert.equal(header(r.headers, name.toLowerCase()), value)
  }
  const challenges = sent.map(
    (r) => (JSON.parse(r.body.toString()) as { challenge: string }).challenge,
  )
  assert.notEqual(challenges[0], challenges[1])
  assert.notEqual(header(sent[0].headers, 'webhook-id'), header(sent[1].headers, 'webhook-id'))
})
test('maps bad responses and transport errors to challenge_failed', async () => {
  const bad = [
    (c: string) => ({ status: 300, body: JSON.stringify({ challenge: c }) }),
    (c: string) => ({ status: 200, body: JSON.stringify({ challenge: c.slice(1) }) }),
    (c: string) => ({ status: 200, body: JSON.stringify({ challenge: `${c.slice(0, -1)}!` }) }),
    (c: string) => ({ status: 200, body: JSON.stringify({ challenge: `${c}x` }) }),
    (c: string) => ({ status: 200, body: JSON.stringify({ challenge: null }) }),
    (_c: string) => ({ status: 200, body: 'not json' }),
  ]
  for (const respond of bad)
    await rejectsWith(
      async (_url, body) =>
        respond((JSON.parse(body.toString()) as { challenge: string }).challenge),
      'challenge_failed',
    )
  await rejectsWith(async () => {
    throw new Error('transport')
  }, 'challenge_failed')
})
test('clears the 10-second timeout after a fast response', () => {
  const script = `import {verify} from './src/challenge.ts';const d=${JSON.stringify(delivery)};await verify(d,async(_u,b)=>({status:200,body:JSON.stringify({challenge:JSON.parse(b.toString()).challenge})}));`
  execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('..', import.meta.url),
    timeout: 5_000,
  })
})
test('times out at 10 seconds with Error("timeout")', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let done = false
  const pending = verify(delivery, () => new Promise<never>(() => {})).then(
    () => {
      done = true
    },
    (error: unknown) => {
      done = true
      return error
    },
  )
  t.mock.timers.tick(9_999)
  await Promise.resolve()
  assert.equal(done, false)
  t.mock.timers.tick(1)
  const error = await pending
  assert.ok(error instanceof Error)
  assert.equal(error.constructor, Error)
  assert.equal(error.message, 'timeout')
})
