import type { Snapshot, Turn } from './types.ts'
import { validateSnapshot } from './snapshot.ts'

const CHUNK_KEYS = new Set([
  'role',
  'text',
  'parts',
  'isThought',
  'thought',
  'finishReason',
  'tokenCount',
  'thoughtsTokenCount',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function fail(message: string): never {
  throw new Error(message)
}

function optionalBoolean(value: Record<string, unknown>, key: string): boolean {
  const field = value[key]
  if (field === undefined) return false
  if (typeof field !== 'boolean') fail('Invalid export: invalid chunk')
  return field
}

export function parseExport(raw: unknown, account: string, chatId: string): Snapshot {
  if (!isRecord(raw)) fail('Invalid export: expected object')

  let title = chatId
  if (raw.title !== undefined) {
    if (typeof raw.title !== 'string') fail('Invalid export: invalid title')
    if (raw.title.trim().length > 0) title = raw.title
  }

  const prompt = raw.chunkedPrompt
  if (!isRecord(prompt)) fail('Invalid export: missing chunkedPrompt')

  const chunks = prompt.chunks
  if (!Array.isArray(chunks)) fail('Invalid export: missing chunks')
  if (chunks.length === 0) fail('Invalid export: empty conversation')

  const turns: Turn[] = []

  for (const chunk of chunks) {
    if (!isRecord(chunk)) fail('Invalid export: invalid chunk')

    for (const key of Object.keys(chunk)) {
      if (!CHUNK_KEYS.has(key)) fail('Invalid export: unsupported content')
    }

    const role: 'user' | 'model' =
      chunk.role === 'user'
        ? 'user'
        : chunk.role === 'model'
          ? 'model'
          : fail('Invalid export: unknown chunk')

    const thoughtChunk = optionalBoolean(chunk, 'isThought') || optionalBoolean(chunk, 'thought')

    if (chunk.finishReason !== undefined) {
      if (typeof chunk.finishReason !== 'string') fail('Invalid export: invalid finish reason')
      if (role === 'model' && chunk.finishReason !== 'STOP') {
        fail('Invalid export: invalid finish reason')
      }
    }

    const hasText = chunk.text !== undefined
    const hasParts = chunk.parts !== undefined
    if (hasText && hasParts) fail('Invalid export: invalid chunk')

    if (hasParts) {
      const parts = chunk.parts
      if (!Array.isArray(parts) || parts.length === 0) fail('Invalid export: empty chunk')

      let text = ''
      let kept = 0

      for (const part of parts) {
        if (!isRecord(part)) fail('Invalid export: invalid chunk')

        for (const key of Object.keys(part)) {
          if (key !== 'text' && key !== 'thought') fail('Invalid export: unsupported content')
        }

        if (typeof part.text !== 'string') fail('Invalid export: unsupported content')
        if (part.thought !== undefined && typeof part.thought !== 'boolean') {
          fail('Invalid export: invalid chunk')
        }
        if (part.thought === true) continue
        if (part.text.length === 0) fail('Invalid export: empty chunk')

        text += part.text
        kept += 1
      }

      if (thoughtChunk || kept === 0) continue

      turns.push({ role, text })
      continue
    }

    if (!hasText) {
      if (thoughtChunk) continue
      fail('Invalid export: empty chunk')
    }

    if (typeof chunk.text !== 'string') fail('Invalid export: invalid chunk')
    if (thoughtChunk) continue
    if (chunk.text.trim().length === 0) fail('Invalid export: empty chunk')

    turns.push({ role, text: chunk.text })
  }

  if (turns.length === 0) fail('Invalid export: empty conversation')

  const snapshot: Snapshot = {
    source: 'aistudio',
    account,
    chatId,
    title,
    url: `https://aistudio.google.com/prompts/${chatId}`,
    turns,
  }

  validateSnapshot(snapshot)
  return snapshot
}
