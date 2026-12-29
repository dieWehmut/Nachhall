import test from 'node:test'
import assert from 'node:assert/strict'
import { fragments, page } from '../src/fragment.ts'

test('fragments preserves code points within maxBytes', () => {
  const text = 'aé中😀𝄞'.repeat(9)
  const chunks = fragments(text, 4)
  assert.equal(chunks.join(''), text)
  assert.ok(chunks.length > 1)
  for (const chunk of chunks) {
    assert.ok(chunk.length > 0)
    assert.ok(Buffer.byteLength(chunk, 'utf8') <= 4)
    assert.doesNotMatch(chunk, /[\uD800-\uDBFF]$/)
    assert.doesNotMatch(chunk, /^[\uDC00-\uDFFF]/)
  }
  assert.deepEqual(fragments('ok', Number.MAX_SAFE_INTEGER), ['ok'])
})

test('fragments handles empty text and validates maxBytes', () => {
  assert.deepEqual(fragments(''), [''])
  assert.deepEqual(fragments('', 4), [''])
  for (const maxBytes of [
    3,
    4.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(() => fragments('abc', maxBytes))
  }
})

test('page fills each JSON array within the byte budget', () => {
  const items = ['alpha', 'beta', 'gamma']
  const limit = Buffer.byteLength(JSON.stringify(['alpha', 'beta']), 'utf8')
  assert.deepEqual(page(items, 0, limit), { items: ['alpha', 'beta'], next: 2 })
  assert.deepEqual(page(items, 2, limit), { items: ['gamma'], next: null })
})

test('page walks synthetic records without gaps', () => {
  const items = Array.from({ length: 31 }, (_, id) => ({ id, text: `${id}-界-😀` }))
  const seen: Array<(typeof items)[number]> = []
  const budget = 140
  let next: number | null = 0
  let pageCount = 0
  while (next !== null) {
    const result: { items: typeof items; next: number | null } = page(items, next, budget)
    assert.ok(result.items.length > 0)
    assert.ok(Buffer.byteLength(JSON.stringify(result.items), 'utf8') <= budget)
    assert.equal(result.next, result.next === null ? null : next + result.items.length)
    seen.push(...result.items)
    next = result.next
    pageCount++
    assert.ok(pageCount <= items.length)
  }
  assert.ok(pageCount > 1)
  assert.deepEqual(seen, items)
})

test('page accepts the end and rejects invalid starts or oversized items', () => {
  const items = [{ id: 1 }, { id: 2 }]
  assert.deepEqual(page(items, items.length, 20), { items: [], next: null })
  assert.deepEqual(page([], 0, 20), { items: [], next: null })
  for (const start of [-1, 0.5, items.length + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => page(items, start, 100))
  }
  assert.throws(() => page(['too large'], 0, 4))
})
