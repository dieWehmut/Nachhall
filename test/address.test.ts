import test from 'node:test'
import assert from 'node:assert/strict'
import { callbackURL, publicIP } from '../src/address.ts'

test('publicIP accepts public IPv4 and rejects non-public ranges', () => {
  for (const address of ['1.1.1.1', '8.8.8.8']) assert.equal(publicIP(address), true, address)
  const denied = [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.1.1',
    '172.16.0.1',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
  ]
  for (const address of denied) assert.equal(publicIP(address), false, address)
  assert.equal(publicIP('not-an-ip'), false)
})

test('publicIP accepts global IPv6 and rejects special or invalid forms', () => {
  for (const address of ['2606:4700:4700::1111', '2001:4860:4860::8888'])
    assert.equal(publicIP(address), true, address)
  const denied = [
    '::',
    '::1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
    '::ffff:8.8.8.8',
    '2001::1',
    '2001:db8::1',
    '2002::1',
    '3fff::1',
    '2606:4700:4700::1111%eth0',
  ]
  for (const address of denied) assert.equal(publicIP(address), false, address)
})

test('callbackURL accepts HTTPS for the exact host and port 443', () => {
  const plain = callbackURL('https://auth.example.com/callback?x=1', 'auth.example.com')
  const explicit = callbackURL('https://auth.example.com:443/callback?x=1', 'auth.example.com')
  assert.ok(plain instanceof URL)
  assert.equal(plain.href, 'https://auth.example.com/callback?x=1')
  assert.equal(explicit.href, plain.href)
})

test('callbackURL rejects scheme, host, port, user info, fragment, and prohibited hosts', () => {
  const raw = [
    'http://auth.example.com/cb',
    'https://sub.auth.example.com/cb',
    'https://auth.example.com.evil.test/cb',
    'https://auth.example.com:8443/cb',
    'https://user:pass@auth.example.com/cb',
    'https://auth.example.com/cb#frag',
    'https://127.0.0.1/cb',
    'https://[2001:4860:4860::8888]/cb',
    'https://localhost/cb',
  ]
  for (const value of raw) assert.throws(() => callbackURL(value, 'auth.example.com'))
})

test('callbackURL rejects authority escapes, controls, backslashes, and malformed URLs', () => {
  const raw = [
    'https://auth%2eexample.com/cb',
    'https://auth.example.com/cb\n',
    'https://auth.example.com\\cb',
    '',
    'not a url',
    'https://',
    'https://auth.example.com:bad/cb',
  ]
  for (const value of raw) assert.throws(() => callbackURL(value, 'auth.example.com'))
})
