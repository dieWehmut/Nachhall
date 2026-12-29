import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Archive } from '../src/store.ts'
import { createRPC } from '../src/mcp.ts'
import { createService } from '../src/server.ts'
import { matches, oauth } from '../src/auth.ts'
import type { Transport, Snapshot } from '../src/types.ts'
const account = 'alpha'
const owner = 'owner'
const host = 'receiver.example.test'
const secret = 'whsec_' + Buffer.alloc(32, 42).toString('base64')
const delivery = { mode: 'webhook', url: 'https://' + host + '/inbox', secret }
const params = { name: 'aistudio.updated', delivery, arguments: { account } }
const subscribe = { jsonrpc: '2.0', id: 1, method: 'events/subscribe', params }
const echo: Transport = async (_u, b) => ({ status: 200, body: b.toString() })
const now = 1800000000000
function snapshot(chatId = 'a', text = 'reply'): Snapshot {
  return {
    source: 'aistudio',
    account,
    chatId,
    url: 'https://aistudio.google.com/prompts/' + chatId,
    title: 'synthetic',
    turns: [
      { role: 'user', text: 'hello' },
      { role: 'model', text },
    ],
  }
}
async function register(store: Archive) {
  const rpc = createRPC(store, account, host, echo)
  const res = (await rpc(subscribe, owner, now)) as any
  assert(res.result.id)
  return res.result.id as string
}

test('persistent retry retains payload and event ID, no delivery before pinning, then coalesces by account', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nachhall-check-'))
  const db = join(dir, 'test.sqlite')
  let store = new Archive(db)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const id = await register(store)
  const s = snapshot()
  store.capture(s)
  store.capture(snapshot('b'))
  store.capture({ ...s, account: 'other' })
  assert.equal(await store.flush(account, echo, 0, now), undefined)
  store.approve(id)
  let first = ''
  const failed = await store.flush(
    account,
    async (_url, body) => {
      first = body.toString()
      throw Error('offline')
    },
    0,
    now,
  )
  assert.equal(failed?.state, 'queued')
  assert.equal(JSON.parse(first).data.conversations, 2)
  assert.equal(JSON.parse(first).data.changes, 4)
  assert(!first.includes('hello'))
  store.db.close()
  store = new Archive(db)
  assert.equal(store.capture(s).changed, 0)
  assert.equal(await store.flush(account, echo, 0, now + 4999), undefined)
  let retry = ''
  const sent = await store.flush(
    account,
    async (_url, body) => {
      retry = body.toString()
      return { status: 202, body: '' }
    },
    0,
    now + 5000,
  )
  assert.equal(first, retry)
  assert.equal(failed?.id, sent?.id)
  assert.equal(sent?.state, 'accepted')
  assert.equal(store.status('other').waiting, 1)
  assert.throws(() => store.read('someone-else', account, sent!.id, 0, now + 5001))
  assert.throws(() => store.read(owner, 'other', sent!.id, 0, now + 5001))
  assert.equal(store.read(owner, account, sent!.id, 0, now + 5001).items.length, 4)
  assert.equal(store.status(account).batches[0].state, 'retrieved')
  store.capture(snapshot('a', 'revision'))
  assert.equal(await store.flush(account, echo, 1800000, now + 5001), undefined)
  const update = await store.flush(account, echo, 1800000, now + 1805000)
  const edits = store.read(owner, account, update!.id, 0, now + 1805001).items
  assert.equal(edits.length, 1)
  assert.equal(edits[0].op, 'edit')
  assert.equal(edits[0].revision, 2)
})

test('long unicode reply reassembles exactly and read progress cannot skip pages', async (t) => {
  const store = new Archive(':memory:')
  t.after(() => store.db.close())
  store.approve(await register(store))
  const content = '🙂你\n\t'.repeat(50000)
  store.capture(snapshot('unicode', content))
  const { id } = (await store.flush(account, echo, 0, now))!
  assert.throws(() => store.read(owner, account, id, 1, now))
  let offset: number | null = 0
  const pieces: string[] = []
  while (offset !== null) {
    const p: { items: any[]; next: number | null } = store.read(owner, account, id, offset, now)
    assert(Buffer.byteLength(JSON.stringify(p.items)) <= 24000)
    for (const v of p.items) if (v.index === 1) pieces.push(v.text)
    if (p.next !== null) assert.equal(store.status(account).batches[0].state, 'accepted')
    offset = p.next
  }
  assert.equal(pieces.join(''), content)
  assert.equal(store.status(account).batches[0].state, 'retrieved')
})

test('challenge required, refresh rotates keys, other destinations denied, revoke and expire fail closed', async (t) => {
  const store = new Archive(':memory:')
  t.after(() => store.db.close())
  const bad = createRPC(store, account, host, async () => ({ status: 200, body: '{}' }))
  assert.equal(((await bad(subscribe, owner, now)) as any).error.code, -32015)
  assert.equal(store.target(account), undefined)
  const id = await register(store)
  store.approve(id)
  const rpc = createRPC(store, account, host, echo)
  const replacement = { ...delivery, secret: 'whsec_' + Buffer.alloc(32, 99).toString('base64') }
  const renewal = { ...subscribe, params: { ...params, delivery: replacement, ttlMs: 5000 } }
  assert.equal(((await rpc(renewal, owner, now + 100)) as any).result.id, id)
  assert(((await rpc(subscribe, 'stranger', now + 150)) as any).error)
  for (const patch of [
    { arguments: { account: 'beta' } },
    { arguments: { account, extra: 1 } },
    { delivery: { ...delivery, url: 'https://elsewhere.example.test/' } },
  ]) {
    assert(
      ((await rpc({ ...subscribe, params: { ...params, ...patch } }, owner, now + 150)) as any)
        .error,
    )
  }
  store.capture(snapshot())
  let signature = ''
  const sent = await store.flush(
    account,
    async (_u, _b, h) => {
      signature = h['webhook-signature']
      return { status: 200, body: '' }
    },
    0,
    now + 200,
  )
  assert.equal(signature.split(' ').length, 2)
  assert.throws(() => store.read(owner, account, sent!.id, 0, now + 5100))
  store.capture(snapshot('b'))
  assert.equal(await store.flush(account, echo, 0, now + 5100), undefined)
  await rpc({ ...subscribe, method: 'events/unsubscribe' }, owner, now + 5200)
  assert.equal(store.target(account)?.approved, false)
  assert.equal(store.target(account)?.binding, undefined)
  assert.throws(() => store.read(owner, account, sent!.id, 0, now + 5200))
})

test('410 and 413 are terminal; transient errors exhaust after six attempts', async (t) => {
  for (const status of [410, 413, 503]) {
    const store = new Archive(':memory:')
    t.after(() => store.db.close())
    store.approve(await register(store))
    store.capture(snapshot())
    let calls = 0
    for (let n = 0; n < 9; n++)
      await store.flush(
        account,
        async () => {
          calls++
          return { status, body: '' }
        },
        0,
        now + n * 180000,
      )
    assert.equal(calls, status === 503 ? 6 : 1)
    assert.equal(store.status(account).batches[0].state, 'failed')
    if (status === 410) assert.equal(store.target(account)?.approved, false)
  }
})
test('partial browser views and stale writes do not create revisions', () => {
  const store = new Archive(':memory:')
  try {
    const s = snapshot()
    store.capture(s, 'page')
    const next = { ...s, turns: [...s.turns, ...s.turns] }
    store.capture(next, 'page', 1)
    assert.throws(() => store.capture(s, 'page'), /partial_view/)
    assert.throws(() => store.capture(snapshot('a', 'stale'), 'page', 1), /stale_revision/)
    assert.equal(store.status(account).revisions, 2)
  } finally {
    store.db.close()
  }
})
test('ingress and MCP permissions are separate; no credentials or content in errors', async (t) => {
  const store = new Archive(':memory:')
  const ingest = 'i'.repeat(43),
    client = 'r'.repeat(43)
  const server = createService(store, account, ingest, {
    host,
    send: echo,
    auth: { check: async (h) => (matches(h, client) ? owner : null) },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    store.db.close()
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  const request = (path: string, key: string, data: unknown, origin?: string) =>
    fetch('http://127.0.0.1:' + address.port + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + key,
        'content-type': 'application/json',
        ...(origin ? { origin } : {}),
      },
      body: JSON.stringify(data),
    })
  assert.equal((await request('/capture', client, { snapshot: snapshot() })).status, 401)
  assert.equal(
    (await request('/capture', ingest, { snapshot: snapshot() }, 'https://evil.invalid')).status,
    403,
  )
  assert.equal((await request('/mcp', ingest, subscribe)).status, 401)
  assert.equal(
    (await request('/capture', ingest, { snapshot: { ...snapshot(), account: 'else' } })).status,
    403,
  )
  assert.equal(
    (
      await request(
        '/capture',
        ingest,
        { snapshot: snapshot() },
        'chrome-extension://' + 'a'.repeat(32),
      )
    ).status,
    200,
  )
  const res = await request('/mcp', client, {
    ...subscribe,
    params: { ...params, delivery: { ...delivery, secret: 'unknown_private_secret' } },
  })
  assert(!(await res.text()).includes('unknown_private_secret'))
  assert.equal(store.status(account).revisions, 1)
  const auth = oauth(
    'https://app.example.test',
    'https://id.example.test',
    'https://id.example.test/keys',
    'sub',
  )
  assert.equal(await auth.check('Bearer bad-token'), null)
  assert.equal(auth.metadata?.resource, 'https://app.example.test/mcp')
})
