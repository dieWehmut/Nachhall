import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { asAccount, expiry, subscriptionId } from '../src/identity.ts'

const DAY = 86_400_000
const NOW = 1_700_000_000_000
const owner = 'owner-1'
const url = 'https://studio.example.test/chats/42'
const account = 'workspace_7'

const expectedId = (ownerValue: string, urlValue: string, accountValue: string): string =>
  `sub_${createHash('sha256')
    .update(JSON.stringify([ownerValue, urlValue, 'aistudio.updated', accountValue]))
    .digest('hex')}`

test('subscriptionId hashes the exact account-scoped tuple', () => {
  const expected = expectedId(owner, url, account)
  assert.equal(subscriptionId(owner, url, account), expected)
  assert.equal(subscriptionId(owner, url, account), expected)
  assert.notEqual(subscriptionId(owner, url, account), subscriptionId(owner, url, 'workspace_8'))
})

test('expiry defaults undefined and null TTLs to 24 hours', () => {
  assert.equal(expiry(NOW), NOW + DAY)
  assert.equal(expiry(NOW, undefined), NOW + DAY)
  assert.equal(expiry(NOW, null), NOW + DAY)
})

test('expiry adds valid TTLs and caps them at seven days', () => {
  assert.equal(expiry(NOW, 1_500), NOW + 1_500)
  assert.equal(expiry(NOW, 7 * DAY), NOW + 7 * DAY)
  assert.equal(expiry(NOW, 8 * DAY), NOW + 7 * DAY)
})

test('expiry rejects invalid TTL values', () => {
  const invalid = [
    0,
    -1,
    1.5,
    '1000',
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ]

  for (const ttlMs of invalid) {
    assert.throws(() => expiry(NOW, ttlMs))
  }
})

test('asAccount enforces the identifier grammar with one static error', () => {
  for (const value of ['A', 'a0_-', 'z'.repeat(128)]) {
    assert.equal(asAccount(value), value)
  }

  const messageFor = (value: unknown): string => {
    try {
      asAccount(value)
    } catch (error) {
      assert.ok(error instanceof Error)
      return error.message
    }
    return assert.fail('expected invalid account to throw')
  }

  const invalid = ['', 'has space', 'bad/name', 'é', 'x'.repeat(129)]
  assert.equal(new Set(invalid.map(messageFor)).size, 1)
})
