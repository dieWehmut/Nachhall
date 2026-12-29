import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { extract, sourceIdentity } from '../extension/extract.js'
import { parseSavedURL } from '../extension/route.js'
import { parseExport } from '../src/import.ts'
import { textOf } from '../extension/text.js'
import { stageState, enqueue } from '../extension/queue.js'
import { composer, submit, dotName, isDotRoute } from '../extension/dot.js'
import {
  matchesPin,
  ready,
  diff,
  splitText,
  uniqueTab,
  badge,
  nextDelay,
  isDotPath,
  digest,
  formatPacket,
} from '../extension/core.js'

const cases = JSON.parse(
  readFileSync(new URL('../fixtures/browser-cases.json', import.meta.url), 'utf8'),
)
const docOf = (html) => new JSDOM(html).window.document
const url = 'https://aistudio.google.com/prompts/demo'
const turn = (body) => '<ms-chat-turn>' + body + '</ms-chat-turn>'
const user = (text) =>
  turn(
    '<div class="chat-turn-container user"><div class="user-prompt-container"><div class="turn-content">' +
      text +
      '</div></div></div>',
  )
const model = (text) =>
  turn(
    '<div class="chat-turn-container model"><ms-prompt-chunk>' + text + '</ms-prompt-chunk></div>',
  )
const answer = model('<ms-cmark-node>OK</ms-cmark-node>')
function visible(html, index, expected) {
  const read = () => extract(docOf(html), url, 'test').turns[index].text
  if (expected === null) assert.throws(read)
  else assert.ok(read().includes(expected))
}
const checks = {
  route: ({ url, id }) =>
    id === null
      ? assert.throws(() => parseSavedURL(url))
      : assert.equal(parseSavedURL(url).chatId, id),
  source: ({ html, expected }) => visible(user(html) + answer, 0, expected),
  reply: ({ html, expected }) => visible(user('A') + model(html), 1, expected),
  turns: ({ before, after, expected }) => assert.deepEqual(diff(before, after), expected),
  chunks: ({ text, limit }) => {
    const parts = splitText(text, limit)
    assert.equal(parts.join(''), text)
    assert(parts.every((p) => Buffer.byteLength(p) <= limit))
  },
  pin: ({ pinned, live, allowed }) => assert.equal(matchesPin(pinned, live), allowed),
  guard: ({ state, allowed }) => assert.equal(ready(state), allowed),
  export: ({ raw, accepted }) =>
    accepted
      ? assert.doesNotThrow(() => parseExport(raw, 'a', 'demo'))
      : assert.throws(() => parseExport(raw, 'a', 'demo')),
  target: ({ path, ok }) => {
    assert.equal(isDotPath(path), ok)
    assert.equal(isDotRoute(path), false)
  },
  editor: ({ html, ready }) => assert.equal(!composer(docOf(html)).blocked, ready),
  role: ({ html, ok }) => visible(turn(html) + answer, 1, ok ? 'OK' : null),
  draft: ({ draft, block }) => {
    const doc = docOf(cases.editor[0].html)
    doc.querySelector('.ProseMirror').textContent = draft
    assert.equal(composer(doc).blocked, block)
  },
  tab: ({ tabs, expected }) => assert.equal(uniqueTab(tabs), expected),
  badge: ({ n, expected }) =>
    expected === null ? assert.throws(() => badge(n)) : assert.equal(badge(n), expected),
  backoff: ({ failures, ms }) =>
    ms === null ? assert.throws(() => nextDelay(failures)) : assert.equal(nextDelay(failures), ms),
  transition: ({ before, after, expected }) => assert.equal(stageState(before, after), expected),
  screen: ({ html, valid }) => assert.equal(!!sourceIdentity(docOf(html)), valid),
  safe: ({ html, expected }) =>
    assert.equal(
      textOf(docOf('<span id="test">' + html + '</span>').querySelector('#test')).trim(),
      expected,
    ),
}
for (const [name, handler] of Object.entries(checks)) {
  assert.equal(cases[name].length, 10)
  cases[name].forEach((entry, i) => test(name + ' case ' + (i + 1), () => handler(entry)))
}

function simulatedDot() {
  const dom = new JSDOM(
    '<button aria-label="打开 Example 的个人资料"></button>' + cases.editor[0].html,
    { url: 'https://chatgpt.com/dots/aa~bb' },
  )
  const doc = dom.window.document
  const { editor, button } = composer(doc)
  button.disabled = true
  editor.getClientRects = button.getClientRects = () => [{}]
  doc.hasFocus = () => false
  Object.defineProperty(doc, 'visibilityState', { value: 'hidden' })
  const clicks = []
  doc.execCommand = (cmd, _, text) => {
    assert.equal(cmd, 'insertText')
    editor.textContent = text
    button.disabled = false
    return true
  }
  button.onclick = () => {
    clicks.push(editor.textContent)
    editor.textContent = ''
    button.disabled = true
  }
  return { doc, editor, button, clicks }
}
test('synthetic saved page → queue → simulated dot: initial, duplicate then one new reply', async () => {
  const { doc, clicks } = simulatedDot()
  const snap = extract(docOf(user('Hello') + answer), url, 'demo')
  const first = enqueue(null, snap)
  assert.equal(first.state, 'save')
  const send = (job) => submit(doc, '/dots/aa~bb', 'Example', job.packets[0], async () => true)
  assert.equal(await send(first.job), 'submitted')
  assert.equal(enqueue(first.record, snap).state, 'same')
  const second = enqueue(
    first.record,
    extract(docOf(user('Hello') + answer + user('Next') + answer), url, 'demo'),
  )
  assert.equal(await send(second.job), 'submitted')
  assert.equal(clicks.length, 2)
  assert(clicks[1].includes('Next') && !clicks[1].includes('Hello'))
})
test('a different account, nonempty draft, user focus or revoked permission prevents click', async () => {
  const { doc, editor, clicks } = simulatedDot()
  const call = (permit = async () => true) =>
    submit(doc, '/dots/aa~bb', 'Example', 'synthetic', permit)
  assert.equal(
    await submit(doc, '/dots/wrong~pair', 'Example', 'payload', async () => true),
    'blocked',
  )
  editor.textContent = 'draft'
  assert.equal(await call(), 'blocked')
  assert.equal(editor.textContent, 'draft')
  editor.textContent = ''
  doc.hasFocus = () => true
  assert.equal(await call(), 'blocked')
  doc.hasFocus = () => false
  let checks = 0
  assert.equal(await call(async () => ++checks === 1), 'uncertain')
  assert.equal(clicks.length, 0)
})
test('an inactive non-modal chat frame does not block the active dot editor', async () => {
  const { doc, clicks } = simulatedDot()
  doc.body.insertAdjacentHTML(
    'beforeend',
    '<aside inert><section role="dialog" aria-modal="false"></section></aside>',
  )
  assert.equal(composer(doc).busy, false)
  assert.equal(
    await submit(doc, '/dots/aa~bb', 'Example', 'test-only', async () => true),
    'submitted',
  )
  assert.deepEqual(clicks, ['test-only'])
})
test('actual dialogs, visible overlays and active generation still stop delivery', () => {
  const { doc } = simulatedDot()
  const host = doc.createElement('aside')
  doc.body.append(host)
  for (const html of [
    '<section role="dialog" aria-modal="false"></section>',
    '<section role="dialog" aria-modal="true"></section>',
    '<dialog open></dialog>',
    '<button aria-label="Stop generating"></button>',
  ]) {
    host.innerHTML = html
    assert.equal(composer(doc).blocked, true)
  }
  host.setAttribute('aria-hidden', 'true')
  host.innerHTML = '<section role="dialog" aria-modal="false"></section>'
  assert.equal(composer(doc).blocked, false)
  host.firstElementChild.getClientRects = () => [{}]
  assert.equal(composer(doc).blocked, true)
})
test('only named dots with a full path can be targets', () => {
  assert.equal(dotName(docOf('<button aria-label="Open Test’s profile"></button>')), 'Test')
  assert(!isDotRoute('/dots'))
  assert(!isDotRoute('/c/abc'))
  assert(isDotRoute('/dots/' + 'a'.repeat(64) + '~' + 'b'.repeat(32)))
})
test('metadata labels remain stable and packet text is inert', async () => {
  assert.equal(
    await digest('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
  const data = '<img src=x>\n示例'
  assert(formatPacket('id', 1, 2, data).endsWith(data))
})
