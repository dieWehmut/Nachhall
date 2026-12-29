import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { extract } from '../extension/extract.js'
import type { Snapshot } from '../src/types.ts'

const user = (inner: string) =>
  `<ms-chat-turn><div class="chat-turn-container user"><div class="user-prompt-container"><div class="turn-content">${inner}</div></div></div></ms-chat-turn>`
const model = (inner: string) =>
  `<ms-chat-turn><div class="chat-turn-container model"><ms-prompt-chunk>${inner}</ms-prompt-chunk></div></ms-chat-turn>`

function extractFrom(
  html: string,
  url = 'https://aistudio.google.com/prompts/chat42',
  account = 'reader@example.test',
): Snapshot {
  const dom = new JSDOM(
    `<!doctype html><title>Saved chat</title><h1 class="chat-title" data-test-id="chat-title">Saved chat</h1>${html}`,
    { url: 'https://aistudio.google.com/' },
  )
  return extract(dom.window.document, url, account)
}

function rejectChinese(call: () => unknown): void {
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof Error)
    const message = (error as Error).message
    assert.match(message, /[\u4e00-\u9fff]/)
    assert.ok(
      message.length > 0 && message.length <= 32 && !/reader@example\.test|chat42/.test(message),
    )
    return true
  })
}

test('extracts saved turns and canonicalizes supported routes', () => {
  const html = user('<p>Hello</p>') + model('<ms-cmark-node><p>Hi</p></ms-cmark-node>')
  const paths = [
    '/prompts/chat42',
    '/app/prompts/chat42',
    '/u/7/prompts/chat42',
    '/app/u/7/prompts/chat42',
  ]
  for (const path of paths) {
    const snapshot = extractFrom(
      html,
      `https://aistudio.google.com${path}?q=1#top`,
      'owner42@example.test',
    )
    assert.deepEqual(
      [snapshot.source, snapshot.account, snapshot.chatId, snapshot.title, snapshot.url],
      [
        'aistudio',
        'owner42@example.test',
        'chat42',
        'Saved chat',
        `https://aistudio.google.com${path}`,
      ],
    )
    assert.deepEqual(
      snapshot.turns.map(({ role }) => role),
      ['user', 'model'],
    )
    assert.match(snapshot.turns[0]!.text, /Hello/)
    assert.match(snapshot.turns[1]!.text, /Hi/)
  }
})

test('filters chrome and preserves blocks, code whitespace, and nested nodes once', () => {
  const prompt =
    '<p>Prompt</p><button>BUTTON</button><div class="toolbar" role="toolbar">TOOLBAR</div><textarea>INPUT_UI</textarea><span hidden>HIDDEN</span><ms-thought-chunk>USER_THOUGHT</ms-thought-chunk>'
  const reply =
    '<ms-thought-chunk>MODEL_THOUGHT</ms-thought-chunk><ms-cmark-node><p>Alpha</p><p>Beta</p><pre><code>line one\n\n  indented</code></pre><ms-cmark-node>ONCE</ms-cmark-node></ms-cmark-node>'
  const snapshot = extractFrom(user(prompt) + model(reply))
  assert.doesNotMatch(snapshot.turns[0]!.text, /BUTTON|TOOLBAR|INPUT_UI|HIDDEN|USER_THOUGHT/)
  const text = snapshot.turns[1]!.text
  assert.doesNotMatch(text, /MODEL_THOUGHT/)
  assert.match(text, /Alpha\s+Beta/)
  assert.ok(text.includes('line one\n\n  indented'))
  assert.equal(text.split('ONCE').length - 1, 1)
})

test('rejects unsupported routes and incomplete conversations with Chinese errors', () => {
  const good = user('<p>Q</p>') + model('<ms-cmark-node><p>A</p></ms-cmark-node>')
  for (const url of [
    'http://aistudio.google.com/prompts/chat42',
    'https://example.test/prompts/chat42',
    'https://aistudio.google.com/prompts/chat42/edit',
    'https://aistudio.google.com/u/x/prompts/chat42',
    'oops',
  ])
    rejectChinese(() => extractFrom(good, url))
  const ambiguous =
    '<ms-chat-turn><div class="chat-turn-container user"><div class="user-prompt-container"><div class="turn-content">A</div></div></div><div class="chat-turn-container user"><div class="user-prompt-container"><div class="turn-content">B</div></div></div></ms-chat-turn>'
  for (const html of [
    '',
    user('<p>Q</p>'),
    model('<ms-cmark-node><p>A</p></ms-cmark-node>'),
    user('<p>Q</p>') + model('<ms-thought-chunk>thinking</ms-thought-chunk>'),
    ambiguous + model('<ms-cmark-node><p>A</p></ms-cmark-node>'),
  ])
    rejectChinese(() => extractFrom(html))
})

test('rejects generating, attachment, and unsupported function states', () => {
  const generating =
    user('<p>Q</p>') +
    '<ms-chat-turn class="generating" aria-busy="true" data-generating="true"><div class="chat-turn-container model generating"><ms-prompt-chunk><ms-cmark-node><p>Partial</p><button aria-label="Stop generating">Stop generating</button></ms-cmark-node></ms-prompt-chunk></div></ms-chat-turn>'
  const attachment =
    user('<p>Q</p><div class="attachment"><ms-attachment>file.pdf</ms-attachment></div>') +
    model('<ms-cmark-node><p>A</p></ms-cmark-node>')
  const fn =
    user('<p>Q</p>') +
    model(
      '<ms-function-call class="function-call">calc</ms-function-call><ms-cmark-node><p>A</p></ms-cmark-node>',
    )
  for (const html of [generating, attachment, fn]) rejectChinese(() => extractFrom(html))
})
