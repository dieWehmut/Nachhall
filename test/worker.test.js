import test from 'node:test'
import assert from 'node:assert/strict'
import { enqueue } from '../extension/queue.js'
import { readFileSync } from 'node:fs'

const source = 'https://aistudio.google.com'
const chat = 'https://chatgpt.com'
const original = { target: 'Test Dot', route: '/dots/fake~receiver' }
const studio = { source: 'synthetic', label: 's…@example.test' }
const url = source + '/u/1/prompts/example'
const snapshot = {
  source: 'aistudio',
  account: studio.source,
  url,
  chatId: 'example',
  title: 'Test',
  turns: [
    { role: 'user', text: 'Hello' },
    { role: 'model', text: 'Reply' },
  ],
}
const runtimeId = 'nachhall-test'
const popupSender = { id: runtimeId, url: 'chrome-extension://nachhall-test/popup.html' }
const fromSource = { id: runtimeId, origin: source, frameId: 0, tab: { id: 1 } }
const fromDot = { id: runtimeId, origin: chat, frameId: 0, tab: { id: 2 } }
let version = 0
async function harness(storage = {}) {
  const tabs = [
    { id: 1, url, active: true },
    { id: 2, url: chat + original.route, active: false },
  ]
  const observed = {
    source: studio,
    target: original,
    submitted: [],
    attempts: 0,
    mode: 'ok',
    watch: false,
  }
  let receive
  const event = { addListener() {} }
  function message(m, sender = popupSender) {
    return new Promise((resolve) => {
      if (!receive(m, sender, resolve)) resolve(null)
    })
  }
  globalThis.chrome = {
    storage: {
      session: {
        async get() {
          return {}
        },
        async set() {},
        async remove() {},
      },
      local: {
        async setAccessLevel(options) {
          assert.equal(options.accessLevel, 'TRUSTED_CONTEXTS')
        },
        async get(k) {
          return Array.isArray(k)
            ? Object.fromEntries(k.map((key) => [key, structuredClone(storage[key])]))
            : { [k]: structuredClone(storage[k]) }
        },
        async set(obj) {
          Object.assign(storage, structuredClone(obj))
        },
        async remove(k) {
          delete storage[k]
        },
      },
    },
    action: { async setBadgeText() {} },
    runtime: {
      id: runtimeId,
      getURL: (p) => 'chrome-extension://nachhall-test/' + p,
      onMessage: {
        addListener(fn) {
          receive = fn
        },
      },
      onStartup: event,
      onInstalled: event,
    },
    alarms: {
      onAlarm: event,
      async get() {
        return true
      },
    },
    tabs: {
      async get(id) {
        return tabs.find((t) => t.id === id)
      },
      async query() {
        return tabs
      },
      async create({ url }) {
        tabs.push({ id: tabs.length + 1, url })
      },
      async sendMessage(id, m) {
        if (m.kind === 'probe') return id === 1 ? observed.source : observed.target
        if (m.kind === 'watch') {
          observed.watch = m.source
          return true
        }
        if (m.kind === 'deliver') {
          observed.attempts++
          if (observed.mode === 'disappear') throw Error('tab closed')
          if (observed.mode === 'busy') return 'blocked'
          const check = () => message({ kind: 'check', ticket: m.ticket }, fromDot)
          if (!(await check()).allowed) return 'blocked'
          if (observed.mode === 'switch')
            observed.target = { ...original, route: '/dots/other~dot' }
          if (observed.mode === 'pause') void message({ kind: 'pause' })
          if (!(await check()).allowed) return 'uncertain'
          observed.submitted.push(m.packet)
          return 'submitted'
        }
      },
    },
  }
  await import('../extension/worker.js?revision=' + ++version)
  const status = () => message({ kind: 'status' })
  const connect = async () => message({ kind: 'connect', pair: (await status()).pair })
  const capture = async (s = snapshot) => {
    const reply = await message({ kind: 'capture', snapshot: s }, fromSource)
    await status()
    return reply
  }
  return { observed, tabs, storage, message, status, connect, capture }
}
test('two website logins connect on explicit opt-in; ordinary browser pages cannot start sync', async () => {
  const a = await harness()
  assert.equal((await a.status()).connected, false)
  assert((await a.capture()).stop)
  assert.equal(
    await a.message({ kind: 'connect' }, { ...fromSource, origin: 'https://example.test' }),
    null,
  )
  assert.equal((await a.connect()).connected, true)
  assert.equal(a.observed.watch, studio.source)
  assert((await a.capture()).ok)
  assert((await a.capture()).ok)
  assert.equal(a.observed.submitted.length, 1)
  assert.equal((await a.status()).sent, 1)
  await a.message({ kind: 'pause' })
  assert.equal((await a.status()).enabled, false)
  assert((await a.capture()).stop)
})
test('missing logins open official websites only; a sign-in completes the pending connection', async () => {
  const a = await harness()
  a.tabs.length = 0
  assert((await a.connect()).pending)
  assert.deepEqual(
    a.tabs.map((t) => t.url),
    [source + '/', chat + '/dots'],
  )
  a.tabs[1].url = chat + original.route
  await a.message({ kind: 'hello' }, fromSource)
  assert((await a.status()).connected)
})
test('click is cancelled if user pauses or identities change mid-flight', async () => {
  for (const mode of ['pause', 'switch']) {
    const a = await harness()
    await a.connect()
    a.observed.mode = mode
    await a.capture()
    assert.equal(a.observed.submitted.length, 0)
    assert.equal((await a.status()).uncertain, true)
  }
})
test('worker restart preserves uncertain outcome and never silently retries', async () => {
  const a = await harness()
  await a.connect()
  a.observed.mode = 'disappear'
  await a.capture()
  assert((await a.status()).uncertain)
  const b = await harness(a.storage)
  await b.message({ kind: 'hello' }, fromSource)
  assert((await b.status()).uncertain)
  assert.equal(b.observed.attempts, 0)
  await b.message({ kind: 'resolve', skip: false, batch: (await b.status()).batch })
  assert.equal(b.observed.submitted.length, 1)
  assert.equal((await b.status()).count, 0)
})
test('ambiguous dot, unmatched Google login and stale source URL fail closed', async () => {
  const a = await harness()
  await a.connect()
  a.observed.source = { ...studio, source: 'another' }
  assert((await a.capture()).stop)
  a.observed.source = studio
  a.tabs[0].url = source + '/prompts/unrelated'
  assert.equal((await a.capture()).ok, false)
  a.tabs[0].url = url
  a.tabs.push({ ...a.tabs[1], id: 3 })
  assert((await a.status()).conflict)
  await a.capture()
  assert.equal(a.observed.attempts, 0)
})
test('busy editor stays queued and can later recover without duplicating the capture', async () => {
  const a = await harness()
  await a.connect()
  a.observed.mode = 'busy'
  await a.capture()
  assert.equal((await a.status()).count, 1)
  assert.equal((await a.status()).uncertain, false)
  a.observed.mode = 'ok'
  a.storage[a.storage.settings.key].next = 0
  await a.message({ kind: 'hello' }, fromSource)
  assert.equal(a.observed.submitted.length, 1)
})
test('long input can be reassembled from one-line packets and no text is lost', () => {
  const text = '😀\n    if (a < b) return "X"\n'.repeat(2000)
  const { job } = enqueue(null, {
    ...snapshot,
    turns: [snapshot.turns[0], { role: 'model', text }],
  })
  assert(job.packets.length > 2)
  const payload = job.packets
    .map((p) => {
      assert(!p.includes('\n'))
      return JSON.parse(p.slice(p.indexOf('] ') + 2))
    })
    .join('')
  assert.equal(JSON.parse(payload).changes[1].turn.text, text)
})
test('if only Google is logged in, the pending connection must not pair a switched account', async () => {
  const a = await harness()
  a.tabs.pop()
  await a.connect()
  a.tabs[1].url = chat + original.route
  a.observed.source = { ...studio, source: 'unapproved' }
  await a.message({ kind: 'hello' }, fromDot)
  assert.equal((await a.status()).connected, false)
  assert.equal((await a.status()).pending, true)
  assert((await a.capture()).stop)
})
test('the active dot tab cannot receive automatic messages, even if browser focus leaves the window', async () => {
  const a = await harness()
  a.tabs[1].active = true
  await a.connect()
  await a.capture()
  assert.equal(a.observed.attempts, 0)
  assert.equal((await a.status()).count, 1)
  a.tabs[1].active = false
  await a.message({ kind: 'hello' }, fromDot)
  assert.equal(a.observed.submitted.length, 1)
})
test('pause survives restarts even before the settings write finishes', async () => {
  const a = await harness()
  await a.connect()
  a.storage.halt = true
  const b = await harness(a.storage)
  assert.equal((await b.status()).enabled, false)
  assert((await b.capture()).stop)
  await b.connect()
  assert.equal((await b.status()).enabled, true)
})
test('manifest does not require server, cookie, debugger or unrestricted tab permissions', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'),
  )
  assert.deepEqual(manifest.host_permissions, [source + '/*', chat + '/*'])
  assert.deepEqual(manifest.permissions, ['storage', 'scripting', 'alarms'])
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.action.default_popup, 'popup.html')
  assert.equal(manifest.background.service_worker, 'worker.js')
  for (const cs of manifest.content_scripts) assert.deepEqual(cs.matches, manifest.host_permissions)
  const dir = new URL('../extension/', import.meta.url)
  for (const name of [
    'worker.js',
    'bridge.js',
    'core.js',
    'queue.js',
    'dot.js',
    'route.js',
    'extract.js',
    'popup.js',
    'text.js',
  ]) {
    const code = readFileSync(new URL(name, dir), 'utf8')
    assert.doesNotMatch(code, /\b(?:fetch|WebSocket|XMLHttpRequest|sendBeacon|eval)\s*\(/)
    for (const [, relative] of code.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      assert(relative.startsWith('./'))
      assert(readFileSync(new URL(relative, dir), 'utf8').length > 0)
    }
  }
})
