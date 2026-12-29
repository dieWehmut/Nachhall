import type { Change, Turn } from './types.ts'

const sameTurn = (a: Turn, b: Turn): boolean => a.role === b.role && a.text === b.text

export function changes(before: Turn[], after: Turn[]): Change[] {
  const result: Change[] = []
  const common = Math.min(before.length, after.length)
  for (let i = 0; i < common; i++) {
    const prev = before[i] as Turn
    const next = after[i] as Turn
    if (!sameTurn(prev, next)) {
      result.push({ index: i, op: 'edit', turn: { role: next.role, text: next.text } })
    }
  }
  for (let i = common; i < before.length; i++) {
    result.push({ index: i, op: 'remove' })
  }
  for (let i = common; i < after.length; i++) {
    const next = after[i] as Turn
    result.push({ index: i, op: 'add', turn: { role: next.role, text: next.text } })
  }
  return result
}

export function paginate<T>(
  items: T[],
  offset: number,
  take: number,
): { items: T[]; next: number | null } {
  if (!Number.isInteger(offset) || offset < 0 || offset > items.length) {
    throw new RangeError('offset out of bounds')
  }
  if (!Number.isInteger(take) || take < 1 || take > 100) {
    throw new RangeError('take must be an integer between 1 and 100')
  }
  const end = Math.min(offset + take, items.length)
  return { items: items.slice(offset, end), next: end < items.length ? end : null }
}
