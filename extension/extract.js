import { parseSavedURL } from './route.js'
import { textOf } from './text.js'

const hidden =
  '[hidden],[aria-hidden="true"],ms-thought-chunk,.ms-thought-chunk,[style*="display:none"],[style*="display: none"]'
const busy = '[aria-busy="true"],.generating,.streaming,[data-generating="true"]'
const unsupported =
  'ms-attachment,.attachment,ms-function-call,ms-function-response,ms-function-call-chunk,ms-function-response-chunk,ms-file-chunk,ms-image-chunk,ms-audio-chunk,ms-video-chunk'
function required(nodes) {
  if (nodes.length !== 1) throw Error('页面内容不完整')
  return nodes[0]
}
export function sourceIdentity(doc) {
  const accounts = doc.querySelectorAll('button.account-switcher-button[aria-label]')
  if (accounts.length !== 1) return ''
  const label = accounts[0].getAttribute('aria-label').trim()
  const visibleEmail = accounts[0].innerText?.match(/[^\s(（:：<>]+@[^\s)）<>]+/)?.[0]
  if (visibleEmail) return visibleEmail.toLowerCase()
  if (/^(Google\s*(账号|帐号|Account)|Sign in|登录)$/i.test(label)) return ''
  return label.match(/[^\s(（:：<>]+@[^\s)）<>]+/)?.[0]?.toLowerCase() || label
}
function visible(root, selector) {
  return [...root.querySelectorAll(selector)].filter((node) => !node.closest(hidden))
}
/** @returns {import('../src/types.ts').Snapshot} */
export function extract(doc, url, account) {
  const route = parseSavedURL(url)
  const fail = () => {
    throw Error('需要完整的文本对话')
  }
  if (
    doc.querySelector(
      'button[aria-label*="Stop generating" i],button[aria-label*="停止生成"],button[aria-label="Stop run"]',
    )
  )
    fail()
  const turns = visible(doc, 'ms-chat-turn').map((turn) => {
    if (turn.matches(busy) || turn.querySelector(busy + ',' + unsupported)) fail()
    const container = required(
      visible(turn, '.chat-turn-container.user,.chat-turn-container.model'),
    )
    if (container.classList.contains('user') === container.classList.contains('model')) fail()
    const role = container.classList.contains('user') ? 'user' : 'model'
    const blocks = []
    if (role === 'user')
      blocks.push(required(visible(container, '.user-prompt-container .turn-content')))
    else {
      for (const chunk of visible(container, 'ms-prompt-chunk')) {
        if (chunk.parentElement.closest('ms-prompt-chunk')) continue
        const roots = visible(chunk, 'ms-cmark-node').filter(
          (e) => !e.parentElement.closest('ms-cmark-node'),
        )
        if (!roots.length && !chunk.querySelector('ms-thought-chunk')) fail()
        blocks.push(...roots)
      }
    }
    if (blocks.some((b) => b.querySelector('img,video,audio,canvas'))) fail()
    const text = blocks.map((b) => textOf(b).replace(/^\n|\n$/g, '')).join('\n')
    if (!text.trim()) fail()
    return { role, text }
  })
  if (turns[0]?.role !== 'user' || turns.at(-1)?.role !== 'model' || turns.length > 10000) fail()
  const title = (
    doc.querySelector('.chat-title,[data-test-id="chat-title"]')?.textContent ||
    doc.title ||
    route.chatId
  )
    .trim()
    .slice(0, 512)
  return { source: 'aistudio', account, ...route, title, turns }
}
