import test from 'node:test'
import assert from 'node:assert/strict'
import { eventDefinition, makeEvent } from '../src/event.ts'

test('event definition advertises the webhook event', () => {
  assert.equal(eventDefinition.name, 'aistudio.updated')
  assert.equal(typeof eventDefinition.description, 'string')
  assert.ok(eventDefinition.description.trim().length > 0)
  assert.deepEqual(eventDefinition.delivery, ['webhook'])
})

test('input schema accepts only a string account', () => {
  const schema = eventDefinition.inputSchema
  assert.equal(schema.type, 'object')
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(schema.required, ['account'])
  assert.deepEqual(Object.keys(schema.properties), ['account'])
  assert.equal(schema.properties.account.type, 'string')
})

test('payload schema is closed and carries only aggregate counts', () => {
  const schema = eventDefinition.payloadSchema
  const properties = schema.properties
  assert.equal(schema.type, 'object')
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual([...schema.required].sort(), ['account', 'batch_id', 'changes', 'conversations'])
  assert.deepEqual(Object.keys(properties).sort(), [
    'account',
    'batch_id',
    'changes',
    'conversations',
  ])
  assert.equal(properties.account.type, 'string')
  assert.equal(properties.batch_id.type, 'string')
  assert.equal(properties.changes.type, 'integer')
  assert.equal(properties.conversations.type, 'integer')
})

test('makeEvent builds an ISO-timestamped aggregate event', () => {
  const time = Date.UTC(2026, 0, 2, 3, 4, 5, 678)
  assert.deepEqual(makeEvent('batch-7', time, 'account-synthetic', 4, 2), {
    eventId: 'batch-7',
    name: 'aistudio.updated',
    timestamp: '2026-01-02T03:04:05.678Z',
    cursor: null,
    data: {
      account: 'account-synthetic',
      batch_id: 'batch-7',
      changes: 4,
      conversations: 2,
    },
  })
})
