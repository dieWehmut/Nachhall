import { BlockList, isIP } from 'node:net'

function list(kind: 'ipv4' | 'ipv6', ranges: ReadonlyArray<readonly [string, number]>): BlockList {
  const result = new BlockList()
  for (const [network, prefix] of ranges) result.addSubnet(network, prefix, kind)
  return result
}

const blocked4 = list('ipv4', [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])

const global6 = list('ipv6', [['2000::', 3]])

const blocked6 = list('ipv6', [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
])

export function publicIP(address: string): boolean {
  if (typeof address !== 'string' || address.includes('%')) return false
  const family = isIP(address)
  if (family === 4) return !blocked4.check(address, 'ipv4')
  if (family === 6) return !blocked6.check(address, 'ipv6') && global6.check(address, 'ipv6')
  return false
}

function publicHostname(value: string): string | null {
  if (!/^[A-Za-z0-9.-]+$/.test(value) || value.length > 253) return null
  const host = value.toLowerCase()
  if (isIP(host) !== 0 || host === 'localhost' || host.endsWith('.localhost')) return null
  const labels = host.split('.')
  if (labels.length < 2) return null
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return null
  }
  const tld = labels[labels.length - 1]
  if (tld === undefined || !/^[a-z]/.test(tld)) return null
  return host
}

function fail(): never {
  throw new TypeError('Invalid callback URL')
}

function parseURL(raw: string): URL {
  try {
    return new URL(raw)
  } catch {
    return fail()
  }
}

export function callbackURL(raw: string, allowedHost: string): URL {
  if (typeof raw !== 'string' || typeof allowedHost !== 'string') return fail()
  const host = publicHostname(allowedHost)
  if (host === null) return fail()
  if (
    raw.length === 0 ||
    raw.includes('\\') ||
    raw.includes('#') ||
    /[\s\u0000-\u001f\u007f-\u009f]/.test(raw) ||
    /%(?![0-9a-f]{2})/i.test(raw) ||
    raw.slice(0, 8).toLowerCase() !== 'https://'
  )
    return fail()
  const rest = raw.slice(8)
  const end = rest.search(/[/?]/)
  const authority = end === -1 ? rest : rest.slice(0, end)
  if (authority.length === 0 || /[@%\[\]]/.test(authority)) return fail()
  const colon = authority.indexOf(':')
  let rawHost = authority
  if (colon !== -1) {
    if (authority.indexOf(':', colon + 1) !== -1 || authority.slice(colon + 1) !== '443')
      return fail()
    rawHost = authority.slice(0, colon)
  }
  if (!/^[A-Za-z0-9.-]+$/.test(rawHost) || rawHost.toLowerCase() !== host || isIP(rawHost) !== 0)
    return fail()
  const url = parseURL(raw)
  if (
    url.protocol !== 'https:' ||
    url.hostname !== host ||
    (url.port !== '' && url.port !== '443') ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== '' ||
    isIP(url.hostname) !== 0
  )
    return fail()
  return url
}
