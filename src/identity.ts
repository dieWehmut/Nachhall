import { createHash } from 'node:crypto'

const HOUR_MS = 60 * 60 * 1000
const DEFAULT_TTL_MS = 24 * HOUR_MS
const MAX_TTL_MS = 7 * 24 * HOUR_MS
const ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export function subscriptionId(owner: string, url: string, account: string): string {
  const payload = JSON.stringify([owner, url, 'aistudio.updated', account])
  return 'sub_' + createHash('sha256').update(payload).digest('hex')
}

export function expiry(now: number, ttlMs?: unknown): number {
  if (ttlMs === undefined || ttlMs === null) {
    return now + DEFAULT_TTL_MS
  }
  if (typeof ttlMs !== 'number' || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
    throw new Error('ttlMs must be a positive safe integer')
  }
  return now + Math.min(ttlMs, MAX_TTL_MS)
}

export function asAccount(value: unknown): string {
  if (typeof value !== 'string' || !ACCOUNT_PATTERN.test(value)) {
    throw new Error('invalid account')
  }
  return value
}
