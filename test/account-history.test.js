import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { spawnSync } from 'node:child_process'
import { syncHistory } from '../account-sync/connector.js'

const source = readFileSync(new URL('../account-sync/Code.gs', import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../account-sync/relay.mjs', import.meta.url))
const runtime = {}
runInNewContext(source, runtime)
const cfg = {
  source: 'owner@example.test',
  sender: 'target@example.test',
  folder: 'folder_testing',
  recipient: 'test.123@dotmail.com',
  initial: ['chat_0123456'],
  exclude: ['unrelated_01'],
  testId: 'chat_0123456',
}
const mime = 'application/vnd.google-makersuite.prompt'
const sample = {
  systemInstruction: 'do not transmit configuration',
  runSettings: { key: 'private' },
  chunkedPrompt: {
    chunks: [
      { role: 'user', text: 'unit one', createTime: 'now' },
      {
        role: 'model',
        text: 'ignored thought',
        isThought: true,
        parts: [{ text: 'ignored thought', thought: true }],
      },
      {
        role: 'model',
        text: 'unit two🙂',
        parts: [{ text: 'unit ' }, { text: 'two🙂', thoughtSignature: 'never share' }],
        finishReason: 'STOP',
      },
    ],
  },
}
test('Drive export with aggregate and matching parts produces exactly one visible reply', () => {
  const d = runtime.parseStudio(sample)
  assert.equal(d.turns.length, 2)
  assert.equal(d.turns[1].text, 'unit two🙂')
  assert.doesNotMatch(
    JSON.stringify(d),
    /ignored thought|never share|private|systemInstruction|runSettings/,
  )
  const conflict = structuredClone(sample)
  conflict.chunkedPrompt.chunks[2].text = 'a different answer'
  assert.throws(() => runtime.parseStudio(conflict), /conflicting_text/)
})
test('invalid sources fail with fixed non-content errors', () => {
  for (const x of [
    null,
    {},
    { chunkedPrompt: { chunks: [] } },
    { chunkedPrompt: { chunks: [{ role: 'system', text: 'private' }] } },
  ]) {
    assert.throws(
      () => runtime.parseStudio(x),
      (e) => e.message.startsWith('Nachhall/') && !e.message.includes('private'),
    )
  }
})
test('marked thoughts in a multi-part user or model message never become visible text', () => {
  const s = runtime.parseStudio({
    chunkedPrompt: {
      chunks: [
        { role: 'user', parts: [{ text: 'a' }, { text: 'private', thought: true }, { text: 'b' }] },
      ],
    },
  })
  assert.equal(s.turns[0].text, 'ab')
})
test('media gets an explicit omission; binary data and thought blocks do not pass through', () => {
  const s = runtime.parseStudio({
    chunkedPrompt: {
      chunks: [{ role: 'user', text: 'Question', inlineData: { data: 'hidden payload' } }],
    },
  })
  assert.equal(s.omitted, 1)
  assert.match(s.turns[0].text, /Question/)
  assert.doesNotMatch(JSON.stringify(s), /hidden payload/)
})
test('dot recipient validation rejects extra or non-dot recipients', () => {
  for (const name of ['x', 'test-user', 'a.1', 'a'.repeat(30)])
    assert(runtime.validDot(name + '@dotmail.com'))
  for (const s of [
    '',
    '@dotmail.com',
    'a..b@dotmail.com',
    'a@dotmail.com\nbcc:x',
    'a@dotmail.com,b@dotmail.com',
    'a@dotmail.com.invalid',
    'a'.repeat(31) + '@dotmail.com',
  ])
    assert(!runtime.validDot(s))
})
test('bounded parts preserve UTF8 and whitespace', () => {
  const s = 'Aä漢🙂e\u0301\n𐍈'
  for (const size of [4, 5, 6, 9, 17]) {
    const parts = runtime.splitBytes(s, size)
    assert.equal(parts.join(''), s)
    for (const part of parts)
      assert(Buffer.byteLength(part) <= size && Buffer.from(part).toString() === part)
  }
})
test('only a pending message can send', () => {
  for (const [value, result] of [
    ['pending', 'send'],
    ['submitted', 'skip'],
    ['sending', 'hold'],
    ['uncertain', 'hold'],
    ['unknown', 'hold'],
  ])
    assert.equal(runtime.action(value), result)
})
test('rendering an append preserves original position without resending earlier text', () => {
  const turns = [
    { role: 'user', text: 'alpha' },
    { role: 'model', text: 'beta' },
  ]
  const offset = runtime.prefix(turns.slice(0, 1), turns)
  assert.equal(offset, 1)
  const str = runtime.renderTranscript(
    { title: 'Sample', url: 'https://example.test' },
    turns,
    offset,
  )
  assert.match(str, /\[2 · model\]\nbeta/)
  assert.doesNotMatch(str, /alpha/)
})

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'nachhall-account-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const write = (file, data) => writeFileSync(join(home, file + '.json'), JSON.stringify(data))
  const put = (data, id = cfg.initial[0]) => {
    write('chat-' + id, data)
    const bytes = Buffer.from(JSON.stringify(data))
    return {
      id,
      title: 'test',
      size: String(bytes.length),
      md5_checksum: createHash('md5').update(bytes).digest('hex'),
      mime_type: mime,
      modified_time: '2026-01-01T00:00:00Z',
      parent_ids: [cfg.folder],
    }
  }
  function run(...args) {
    const res = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      env: { ...process.env, NACHHALL_HISTORY: home },
    })
    if (res.status !== 0) throw Error(res.stderr.trim())
    return JSON.parse(res.stdout)
  }
  write('binding', cfg)
  write('inventory', [put(sample)])
  return { run, home, write, put }
}
test('durable full backfill, acknowledgement, idempotent re-scan, new file, append and revision', (t) => {
  const { run, write, put } = setup(t)
  assert.equal(run('prepare').turns, 2)
  const deliver = () => {
    const { ref } = run('peek')
    const message = run('claim', ref)
    assert.equal(message.to, cfg.recipient)
    assert.throws(() => run('claim', ref))
    run('ack', ref, 'abc1234567890')
    return message.body
  }
  const first = deliver()
  assert.match(first, /unit one/)
  assert.equal(run('prepare').parts, 0)
  const more = structuredClone(sample)
  more.chunkedPrompt.chunks.push(
    { role: 'user', text: 'add this' },
    { role: 'model', text: 'reply 2' },
  )
  write('inventory', [put(more)])
  assert.equal(run('prepare').turns, 2)
  const added = deliver()
  assert(!added.includes('unit one') && added.includes('add this'))
  more.chunkedPrompt.chunks[0].text = 'edited'
  write('inventory', [put(more), put(sample, 'second_file_123')])
  assert.equal(run('prepare').changed, 2)
  const update = deliver()
  assert(update.includes('修订全文') && update.includes('edited') && update.includes('首次全文'))
  assert.equal(run('status').chats, 2)
  write('inventory', [put(sample)])
  const reduced = run('prepare')
  assert.equal(reduced.missing.length, 1)
  assert.equal(reduced.blocked[0].reason, 'shorter_snapshot')
  assert.equal(reduced.parts, 0)
})
test('wrong binding, pause and crashed delivery never trigger a silent resubmission', (t) => {
  const { run, write, home } = setup(t)
  run('prepare')
  const { ref } = run('peek')
  writeFileSync(join(home, 'PAUSED'), '')
  assert.throws(() => run('claim', ref), /paused/)
  rmSync(join(home, 'PAUSED'))
  run('claim', ref)
  assert.equal(run('prepare').state, 'sending')
  assert.throws(() => run('claim', ref), /check_sent/)
  write('binding', { ...cfg, recipient: 'different@dotmail.com' })
  assert.throws(() => run('prepare'), /wrong_binding/)
})
test('ignore unrelated files and fail closed on origin or checksum mismatch', (t) => {
  const { run, write, put } = setup(t)
  const f = put(sample)
  for (const item of [
    { ...f, id: cfg.exclude[0] },
    { ...f, parent_ids: ['other'] },
    { ...f, mime_type: 'application/json' },
  ]) {
    write('inventory', [item])
    assert.throws(() => run('prepare'))
  }
  write('inventory', [{ ...f, md5_checksum: '0'.repeat(32) }])
  assert.equal(run('prepare').blocked[0].reason, 'source_mismatch')
})
test('connector hydrates missing parent IDs and follows empty pages without accessing unrelated files', async () => {
  const success = (structuredContent) => ({ structuredContent })
  const account = async () => success({ email: cfg.sender })
  const f = {
    id: cfg.testId,
    title: 'test',
    size: '123',
    mime_type: mime,
    modified_time: '2026-01-01T00:00:00Z',
  }
  let calls = 0
  const tools = {
    exec_command: async ({ cmd }) => {
      if (cmd.includes("'binding'"))
        return {
          output: JSON.stringify({ ...cfg, hashes: { [f.id]: 'a'.repeat(32) } }),
          exit_code: 0,
        }
      if (cmd.includes("'prepare'")) return { output: '{"parts":0,"changed":0}', exit_code: 0 }
      return { output: 'temp.abc', exit_code: 0 }
    },
    mcp__codex_apps__google_drive_get_profile: account,
    mcp__codex_apps__gmail_get_profile: account,
    mcp__codex_apps__google_drive_list_folder_page: async ({ page_token }) =>
      success(
        page_token
          ? { files: [f, { id: 'other', mime_type: 'application/json' }] }
          : { files: [], next_page_token: 'page2' },
      ),
    mcp__codex_apps__google_drive_get_file_metadata: async () => {
      calls++
      return success({ ...f, parent_ids: [cfg.folder], md5_checksum: 'a'.repeat(32) })
    },
  }
  const out = await syncHistory(tools, 'C:\\Private\\NH', 'test')
  assert.equal(calls, 1)
  assert.equal(out.listed, 1)
  assert.equal(out.ignored, 1)
  assert.equal(out.submitted, 0)
  tools.mcp__codex_apps__google_drive_get_profile = async () =>
    success({ email: 'wrong@example.test' })
  await assert.rejects(syncHistory(tools, 'C:\\Private\\NH', 'test'), /wrong_account/)
})
test('standalone cloud transport requires preview, verifies owner, and holds uncertain submissions', () => {
  const cloud = { ...cfg, destination: cfg.recipient }
  const db = new Map(),
    sent = []
  const props = {
    getProperty: (k) => db.get(k),
    setProperty: (k, v) => db.set(k, v),
    setProperties: (x) => Object.entries(x).forEach(([k, v]) => db.set(k, v)),
  }
  const f = {
    getId: () => cfg.testId,
    getName: () => 'test',
    getMimeType: () => mime,
    getSize: () => 200,
    getLastUpdated: () => new Date(400),
    getOwner: () => ({ getEmail: () => cfg.source }),
    isTrashed: () => false,
    getBlob: () => ({ getDataAsString: () => JSON.stringify(sample) }),
  }
  const ctx = {
    console: { log() {} },
    PropertiesService: { getUserProperties: () => props },
    Session: { getEffectiveUser: () => ({ getEmail: () => cfg.sender }) },
    Utilities: {
      base64EncodeWebSafe: (b) => b.toString('base64url'),
      computeDigest: (_, s) => createHash('sha256').update(s).digest(),
      DigestAlgorithm: {},
      Charset: {},
      newBlob: (t) => t,
    },
    DriveApp: {
      getFolderById: () => ({
        ...f,
        getFiles: () => {
          let more = true
          return {
            hasNext: () => more,
            next: () => {
              more = false
              return f
            },
          }
        },
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => 10,
      sendEmail: (m) => {
        sent.push(m)
        throw Error('ambiguous')
      },
    },
  }
  runInNewContext(source, ctx)
  assert.throws(() => ctx.scan('test', cloud), /preview_required/)
  assert.equal(ctx.scan('preview', cloud).processed, 1)
  assert.equal(sent.length, 0)
  assert.throws(() => ctx.scan('test', { ...cloud, sender: 'other@example.test' }), /wrong_sender/)
  assert.equal(ctx.scan('test', cloud).held, 1)
  assert.equal(ctx.scan('test', cloud).held, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, cfg.recipient)
})
