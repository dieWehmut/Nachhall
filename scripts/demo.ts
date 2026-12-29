import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { randomBytes, createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { Archive } from '../src/store.ts'
import { createService } from '../src/server.ts'
import { matches } from '../src/auth.ts'
import { parseExport } from '../src/import.ts'
import type { Transport } from '../src/types.ts'

const archive = new Archive(':memory:')
const token = () => randomBytes(32).toString('base64url')
const key = token(),
  mcp = token(),
  secret = randomBytes(32)
const account = 'demo'
const events: { eventId: string }[] = []
let verified = false
const send: Transport = async (_url, body, headers) => {
  const id = headers['webhook-id']
  const signature = createHmac('sha256', secret)
    .update(id + '.' + headers['webhook-timestamp'] + '.')
    .update(body)
    .digest('base64')
  assert.equal(headers['webhook-signature'], 'v1,' + signature)
  const event = JSON.parse(body.toString())
  if (event.type === 'verification') {
    verified = true
    return { status: 200, body: JSON.stringify({ challenge: event.challenge }) }
  }
  assert(verified)
  assert.equal(event.eventId, id)
  assert.equal(event.name, 'aistudio.updated')
  assert.equal(event.data.batch_id, id)
  events.push(event)
  return { status: 202, body: '' }
}
const service = createService(archive, account, key, {
  host: 'receiver.example.test',
  send,
  auth: { check: async (h) => (matches(h, mcp) ? 'demo-owner' : null) },
})
service.listen(0, '127.0.0.1')
await once(service, 'listening')
const address = service.address()
assert(address && typeof address === 'object')
const base = 'http://127.0.0.1:' + address.port
async function post(path: string, auth: string, data: unknown) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as any
}
let id = 0
async function rpc(method: string, params: unknown = {}) {
  const res = await post('/mcp', mcp, { id: ++id, jsonrpc: '2.0', method, params })
  assert(!res.error)
  return res.result
}
const read = async (batch_id: string) => {
  const result = await rpc('tools/call', {
    name: 'read_ai_studio_batch',
    arguments: { account, batch_id },
  })
  return JSON.parse(result.content[0].text).items
}
try {
  console.log('Nachhall · 合成 AI Studio 数据 → 本机模拟 dot · 不连接外网')
  assert((await rpc('initialize', { protocolVersion: '2025-03-26' })).capabilities.events)
  const [def] = (await rpc('events/list')).events
  const delivery = { mode: 'webhook', url: 'https://receiver.example.test/dot' }
  const subscription = { name: def.name, arguments: { account }, delivery }
  const target = await rpc('events/subscribe', {
    ...subscription,
    delivery: { ...delivery, secret: 'whsec_' + secret.toString('base64') },
  })
  assert(verified)
  archive.approve(target.id)
  console.log('✓ 模拟订阅、签名校验、回调验证及本机绑定')
  const raw = JSON.parse(readFileSync(new URL('../fixtures/chat.json', import.meta.url), 'utf8'))
  const snapshot = parseExport(raw, account, 'sample')
  const capture = () => post('/capture', key, { snapshot })
  assert.equal((await capture()).changed, 4)
  await archive.flush(account, send, 0)
  const first = await read(events[0].eventId)
  assert.equal(first.length, 4)
  assert(!JSON.stringify(first).includes('SKIP_THIS'))
  assert.deepEqual(
    first.map((x: { text: string }) => x.text),
    snapshot.turns.map((t) => t.text),
  )
  console.log('✓ 首次收到 4 条正文，保留代码与表情，跳过思考片段')
  assert.equal((await capture()).changed, 0)
  assert.equal(await archive.flush(account, send, 0), undefined)
  console.log('✓ 重扫无变化，没有重复投递')
  snapshot.turns.push(
    { role: 'user', text: '如何反向排序？' },
    { role: 'model', text: '用 (a,b) => b-a。' },
  )
  assert.equal((await capture()).changed, 2)
  await archive.flush(account, send, 0)
  assert.equal((await read(events[1].eventId)).length, 2)
  console.log('✓ 追加一轮，只取回 2 条新消息')
  await rpc('events/unsubscribe', subscription)
  snapshot.turns[5].text = '修改后的答案'
  assert.equal((await capture()).changed, 1)
  assert.equal(await archive.flush(account, send, 0), undefined)
  assert.equal(events.length, 2)
  console.log('✓ 取消订阅后新增修订只留在本地，累计 2 个模拟事件')
} finally {
  service.close()
  archive.db.close()
}
