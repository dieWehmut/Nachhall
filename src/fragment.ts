// Serialize in array position so toJSON keys match; omitted values are null (4 bytes).
function itemBytes(value: unknown, index: number): number {
  const key = String(index)
  const json = JSON.stringify({ [key]: value }) ?? '{}'
  return json === '{}' ? 4 : Buffer.byteLength(json, 'utf8') - key.length - 5
}

export function fragments(text: string, maxBytes = 12000): string[] {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 4) {
    throw new RangeError('maxBytes must be a safe integer >= 4')
  }
  if (text === '') return ['']
  const chunks: string[] = []
  let start = 0
  let used = 0
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i) ?? 0
    const size = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
    if (used + size > maxBytes) {
      chunks.push(text.slice(start, i))
      start = i
      used = 0
    }
    used += size
    i += cp > 0xffff ? 2 : 1
  }
  chunks.push(text.slice(start))
  return chunks
}

export function page<T>(
  items: T[],
  start: number,
  bytes = 24000,
): { items: T[]; next: number | null } {
  if (!Number.isSafeInteger(start) || start < 0 || start > items.length) {
    throw new RangeError('invalid start')
  }
  if (!Number.isSafeInteger(bytes) || bytes < 2) {
    throw new RangeError('invalid bytes')
  }
  if (start === items.length) return { items: [], next: null }
  const packed: T[] = []
  let used = 2
  for (let i = start; i < items.length; i++) {
    const size = itemBytes(items[i], packed.length)
    const extra = size + (packed.length === 0 ? 0 : 1)
    if (used + extra > bytes) {
      if (packed.length === 0 || (size + 2 > bytes && itemBytes(items[i], 0) + 2 > bytes)) {
        throw new RangeError('item too big')
      }
      return { items: packed, next: i }
    }
    packed.push(items[i])
    used += extra
  }
  return { items: packed, next: null }
}
