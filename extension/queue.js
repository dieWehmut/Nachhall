import { diff, splitText, formatPacket } from './core.js'
import { parseSavedURL } from './route.js'

export function stageState(before, after) {
  const delta = diff(before, after)
  if (!delta.length) return 'same'
  if (
    after.length < before.length ||
    (after.length > before.length && delta.some((c) => c.op !== 'add')) ||
    (after.length === before.length && delta.length === before.length)
  )
    return 'partial'
  return 'save'
}

export function enqueue(old, snapshot) {
  const { turns, chatId, title, url } = snapshot
  if (
    snapshot.source !== 'aistudio' ||
    parseSavedURL(url).chatId !== chatId ||
    typeof title !== 'string' ||
    title.length > 512 ||
    !Array.isArray(turns) ||
    turns.length > 10000 ||
    turns[0]?.role !== 'user' ||
    turns.at(-1)?.role !== 'model' ||
    turns.some(
      (t) => !['user', 'model'].includes(t.role) || typeof t.text !== 'string' || !t.text.trim(),
    )
  )
    throw Error('invalid')
  const before = old?.turns || []
  const state = stageState(before, turns)
  if (state !== 'save') return { state }
  const changes = diff(before, turns)
  const revision = (old?.revision || 0) + 1
  const batch = crypto.randomUUID()
  const serialized = JSON.stringify({ source: 'Google AI Studio', title, url, revision, changes })
  if (new TextEncoder().encode(serialized).length > 8 * 1024 * 1024) throw Error('size')
  const parts = splitText(serialized, 5500)
  const packets = parts.map((p, i) =>
    formatPacket(batch, i + 1, parts.length, parts.length > 1 ? JSON.stringify(p) : p).replace(
      '\n',
      ' ',
    ),
  )
  return {
    state,
    record: { revision, turns, title, url },
    job: { batch, chatId, revision, packets, part: 0 },
  }
}
