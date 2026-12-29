import test from 'node:test'
import assert from 'node:assert/strict'
import { changes, paginate } from '../src/delta.ts'
import type { Turn } from '../src/types.ts'

test('changes is empty for equal transcripts', () => {
  const turns: Turn[] = [
    { role: 'user', text: 'hello' },
    { role: 'model', text: 'hi' },
  ]
  assert.deepEqual(
    changes(
      turns,
      turns.map((turn) => ({ ...turn })),
    ),
    [],
  )
})

test('changes reports positional edits and removals', () => {
  const before: Turn[] = [
    { role: 'user', text: 'one' },
    { role: 'model', text: 'two' },
    { role: 'user', text: 'three' },
  ]
  const after: Turn[] = [
    { role: 'user', text: 'one' },
    { role: 'user', text: 'TWO' },
  ]

  assert.deepEqual(changes(before, after), [
    { index: 1, op: 'edit', turn: after[1] },
    { index: 2, op: 'remove' },
  ])
})

test('changes reports additions with their turns and does not mutate inputs', () => {
  const before: Turn[] = [{ role: 'user', text: 'question' }]
  const after: Turn[] = [
    { role: 'user', text: 'question' },
    { role: 'model', text: 'answer' },
  ]
  const beforeCopy = before.map((turn) => ({ ...turn }))
  const afterCopy = after.map((turn) => ({ ...turn }))

  assert.deepEqual(changes(before, after), [{ index: 1, op: 'add', turn: after[1] }])
  assert.deepEqual(before, beforeCopy)
  assert.deepEqual(after, afterCopy)
})

test('paginate slices and computes next, including offset at length', () => {
  const items = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual(paginate(items, 1, 2), { items: ['b', 'c'], next: 3 })
  assert.deepEqual(paginate(items, 4, 2), { items: ['e'], next: null })
  assert.deepEqual(paginate(items, 5, 2), { items: [], next: null })
  assert.deepEqual(paginate(items, 0, 100), { items, next: null })
})

test('paginate rejects invalid offset and take values', () => {
  const items = ['a', 'b', 'c']
  assert.throws(() => paginate(items, -1, 1))
  assert.throws(() => paginate(items, 4, 1))
  assert.throws(() => paginate(items, 0, 0))
  assert.throws(() => paginate(items, 0, 101))
})
