import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Snapshot } from '../src/types.ts'
import { parseExport } from '../src/import.ts'
import { validateSnapshot } from '../src/snapshot.ts'

const account = 'alpha'
const chatId = 'abc123'
const expected = (title: string, turns: Snapshot['turns']): Snapshot => ({
  source: 'aistudio',
  account,
  chatId,
  title,
  url: 'https://aistudio.google.com/prompts/abc123',
  turns,
})
const exported = (chunks: unknown[], extra: Record<string, unknown> = {}) => ({
  ...extra,
  chunkedPrompt: { chunks },
})
const parseValid = (raw: unknown): Snapshot => {
  const snapshot = parseExport(raw, account, chatId)
  validateSnapshot(snapshot)
  return snapshot
}
const rejects = (chunks: unknown[]) =>
  assert.throws(() => parseExport(exported(chunks), account, chatId), Error)
const errorFor = (chunks: unknown[]): string => {
  try {
    parseExport(exported(chunks), account, chatId)
  } catch (error) {
    assert.ok(error instanceof Error)
    return error.message
  }
  assert.fail('Expected rejection')
}

test('normalizes text chunks and omits thoughts and system instructions', () => {
  const raw = exported(
    [
      { role: 'user', text: 'Hello' },
      { role: 'model', text: 'Hidden thought', isThought: true },
      { role: 'model', text: 'Visible reply', finishReason: 'STOP' },
    ],
    { systemInstruction: { role: 'system', parts: [{ text: 'Excluded' }] } },
  )
  assert.deepEqual(
    parseValid(raw),
    expected(chatId, [
      { role: 'user', text: 'Hello' },
      { role: 'model', text: 'Visible reply' },
    ]),
  )
})

test('supports parts chunks and keeps no thinking parts', () => {
  const raw = exported(
    [
      { role: 'user', parts: [{ text: 'Question' }] },
      {
        role: 'model',
        parts: [
          { text: 'Reasoning', thought: true },
          { text: 'Answer', thought: false },
        ],
      },
    ],
    { title: 'Synthetic title' },
  )
  assert.deepEqual(
    parseValid(raw),
    expected('Synthetic title', [
      { role: 'user', text: 'Question' },
      { role: 'model', text: 'Answer' },
    ]),
  )
})

test('rejects non-text, inline data, files, and functions', () => {
  rejects([
    { role: 'user', text: 'Attached', attachments: [{ mimeType: 'image/png', data: 'AA==' }] },
  ])
  rejects([
    {
      role: 'user',
      parts: [{ text: 'Image' }, { inlineData: { mimeType: 'image/png', data: 'AA==' } }],
    },
  ])
  rejects([
    {
      role: 'user',
      parts: [
        { text: 'File' },
        { fileData: { mimeType: 'text/plain', fileUri: 'https://example.invalid' } },
      ],
    },
  ])
  rejects([
    { role: 'user', text: 'Prompt' },
    { role: 'model', parts: [{ text: 'Call' }, { functionCall: { name: 'synthetic', args: {} } }] },
  ])
  rejects([
    {
      role: 'user',
      parts: [{ text: 'Result' }, { functionResponse: { name: 'synthetic', response: {} } }],
    },
  ])
})

test('rejects empty, unknown, and non-STOP model chunks with safe fixed errors', () => {
  rejects([{ role: 'user', text: '' }])
  rejects([{ role: 'user', parts: [] }])
  rejects([{ role: 'user' }])
  rejects([
    { role: 'user', text: 'Prompt' },
    { role: 'model', text: 'Cut off', finishReason: 'MAX_TOKENS' },
  ])
  rejects([
    { role: 'user', text: 'Prompt' },
    { role: 'model', parts: [{ text: 'Cut off' }], finishReason: 'SAFETY' },
  ])
  assert.equal(
    errorFor([{ role: 'bad-one', text: 'x' }]),
    errorFor([{ role: 'bad-two', text: 'x' }]),
  )
})
