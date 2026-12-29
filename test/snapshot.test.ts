import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateSnapshot } from '../src/snapshot.ts'
import type { Snapshot, Turn } from '../src/types.ts'

const make = (chatId = 'chat_1'): Snapshot => ({
  source: 'aistudio',
  account: 'acct-1',
  chatId,
  title: '',
  url: `https://aistudio.google.com/prompts/${chatId}`,
  turns: [
    { role: 'user', text: 'hi' },
    { role: 'model', text: 'ok' },
  ],
})

const rejected = (value: unknown): string => {
  try {
    validateSnapshot(value)
  } catch (error) {
    if (error instanceof Error) return error.message
    assert.fail('non-Error rejection')
  }
  throw new Error('expected rejection')
}

const alternating = (n: number): Turn[] =>
  Array.from({ length: n }, (_, i): Turn => ({ role: i % 2 ? 'model' : 'user', text: 'x' }))

test('accepts valid snapshots and preserves all text', () => {
  const s: Snapshot = {
    ...make(),
    turns: [
      { role: 'user', text: '  a\n\t🧪 ' },
      { role: 'model', text: '\r\n😀 b ' },
    ],
  }
  assert.deepEqual(validateSnapshot(s), s)
  for (const url of [
    'https://aistudio.google.com/prompts/chat_1',
    'https://aistudio.google.com/app/prompts/chat_1',
    'https://aistudio.google.com/u/12/prompts/chat_1',
  ])
    assert.deepEqual(validateSnapshot({ ...s, url }), { ...s, url })
  const b = make('A'.repeat(128))
  b.account = 'a'.repeat(128)
  b.title = 't'.repeat(512)
  assert.deepEqual(validateSnapshot(b), b)
  const one = make('a')
  one.account = 'a'
  assert.deepEqual(validateSnapshot(one), one)
})

test('rejects invalid shapes, identifiers, titles, and URLs', () => {
  const s = make()
  for (const v of [
    null,
    [],
    { ...s, extra: 1 },
    { ...s, source: 'other' },
    { ...s, title: 1 },
    { ...s, turns: 'x' },
    { ...s, turns: [{ role: 'user', text: 'x', extra: 1 }, s.turns[1]] },
    { ...s, turns: [{ role: 'user' }, s.turns[1]] },
    { ...s, turns: [{ role: 'system', text: 'x' }, s.turns[1]] },
    { ...s, turns: [{ role: 'user', text: 1 }, s.turns[1]] },
  ])
    rejected(v)
  const missing: Partial<Snapshot> = { ...s }
  delete missing.title
  rejected(missing)
  for (const bad of [
    make(''),
    make('new'),
    make('new_chat'),
    make('a'.repeat(129)),
    make('bad.id'),
  ])
    rejected(bad)
  for (const account of ['', 'a'.repeat(129), 'bad acct']) rejected({ ...s, account })
  rejected({ ...s, title: 't'.repeat(513) })
  for (const url of [
    'http://aistudio.google.com/prompts/chat_1',
    'https://aistudio.google.com/prompts/chat_2',
    'https://aistudio.google.com/prompts/chat_1?x=1',
    'https://aistudio.google.com/prompts/chat_1#x',
    'https://user:pass@aistudio.google.com/prompts/chat_1',
    'https://evil.example/prompts/chat_1',
    'https://aistudio.google.com/prompts/chat_1/',
  ])
    rejected({ ...s, url })
})

test('enforces turn count, endpoints, nonblank text, and surrogates', () => {
  const s = make()
  for (const turns of [
    [],
    [{ role: 'model', text: 'x' }, s.turns[1]],
    [s.turns[0], { role: 'user', text: 'x' }],
  ])
    rejected({ ...s, turns })
  for (const text of ['', ' \t\r\n', '\uD800', 'x\uDC00']) {
    rejected({ ...s, turns: [{ role: 'user', text }, s.turns[1]] })
    rejected({ ...s, turns: [s.turns[0], { role: 'model', text }] })
  }
  assert.equal(validateSnapshot({ ...s, turns: alternating(10000) }).turns.length, 10000)
  rejected({ ...s, turns: alternating(10002) })
})

test('enforces 8 MiB serialized size and fixed non-echoing errors', () => {
  const s = make()
  s.turns = [
    { role: 'user', text: 'a' },
    { role: 'model', text: 'a' },
  ]
  const overhead = Buffer.byteLength(JSON.stringify(s), 'utf8'),
    max = 8 * 1024 * 1024
  s.turns[0] = { role: 'user', text: 'a'.repeat(max - overhead + 1) }
  assert.equal(Buffer.byteLength(JSON.stringify(validateSnapshot(s)), 'utf8'), max)
  rejected({
    ...s,
    turns: [{ role: 'user', text: 'a'.repeat(max - overhead - 2) + '😀' }, s.turns[1]],
  })
  const echo = 'INPUT_SENTINEL'
  assert.equal(
    rejected({ ...make(), account: echo + ' ' }),
    rejected({ ...make(), account: 'other input' }),
  )
  for (const v of [
    { ...make(), source: echo },
    { ...make(), title: echo + 'x'.repeat(513) },
    { ...make(), url: `${make().url}?q=${echo}` },
    { ...make(), turns: [{ role: 'user', text: echo + '\uD800' }, make().turns[1]] },
  ])
    assert.equal(rejected(v).includes(echo), false)
})
