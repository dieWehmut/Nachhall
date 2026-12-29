import type { Snapshot, Turn } from './types.ts'

const ERROR = 'invalid snapshot'
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const URL_RE =
  /^https:\/\/aistudio\.google\.com(?:\/app)?(?:\/u\/[0-9]+)?\/prompts\/([A-Za-z0-9_-]{1,128})$/
const LONE_SURROGATE_RE = /\p{Cs}/u
const SNAPSHOT_KEYS = ['source', 'account', 'chatId', 'title', 'url', 'turns']
const TURN_KEYS = ['role', 'text']
const MAX_TURNS = 10000
const MAX_SERIALIZED_BYTES = 8 * 1024 * 1024

function error(): Error {
  return new Error(ERROR)
}

function hasExactKeys(value: object, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value)
  return (
    own.length === keys.length && own.every((key) => typeof key === 'string' && keys.includes(key))
  )
}

export function validateSnapshot(value: unknown): Snapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw error()
  const record = value as Record<string, unknown>
  if (!hasExactKeys(record, SNAPSHOT_KEYS)) throw error()

  const { source, account, chatId, title, url, turns } = record
  if (source !== 'aistudio') throw error()
  if (typeof account !== 'string' || !ID_RE.test(account)) throw error()
  if (
    typeof chatId !== 'string' ||
    !ID_RE.test(chatId) ||
    chatId === 'new' ||
    chatId === 'new_chat'
  )
    throw error()
  if (typeof title !== 'string' || title.length > 512 || LONE_SURROGATE_RE.test(title))
    throw error()
  if (typeof url !== 'string') throw error()
  const urlMatch = URL_RE.exec(url)
  if (!urlMatch || urlMatch[1] !== chatId) throw error()

  if (!Array.isArray(turns) || turns.length < 1 || turns.length > MAX_TURNS) throw error()
  const validatedTurns: Turn[] = []
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]
    if (typeof turn !== 'object' || turn === null || Array.isArray(turn)) throw error()
    if (!hasExactKeys(turn, TURN_KEYS)) throw error()
    const { role, text } = turn as Record<string, unknown>
    if (role !== 'user' && role !== 'model') throw error()
    if (typeof text !== 'string' || text.trim() === '' || LONE_SURROGATE_RE.test(text))
      throw error()
    if (i === 0 && role !== 'user') throw error()
    if (i === turns.length - 1 && role !== 'model') throw error()
    validatedTurns.push({ role, text })
  }

  const snapshot: Snapshot = {
    source: 'aistudio',
    account,
    chatId,
    title,
    url,
    turns: validatedTurns,
  }
  if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > MAX_SERIALIZED_BYTES) throw error()
  return snapshot
}
