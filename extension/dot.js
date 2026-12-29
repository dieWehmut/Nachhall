import { ready } from './core.js'

export function isDotRoute(path) {
  return /^\/dots\/[A-Za-z0-9_-]{1,128}~[A-Za-z0-9_-]{1,128}$/.test(path)
}

export function dotName(doc) {
  const names = [...doc.querySelectorAll('button[aria-label]')]
    .map((b) => {
      const label = b.getAttribute('aria-label').trim()
      return (label.match(/^打开\s*(.+?)\s*的个人资料$/) ||
        label.match(/^Open (.+?)[’']s profile$/i))?.[1]?.trim()
    })
    .filter(Boolean)
  return names.length === 1 ? names[0] : ''
}

export function composer(doc) {
  const editors = doc.querySelectorAll('div.ProseMirror[contenteditable="true"]')
  const buttons = doc.querySelectorAll(
    'button[aria-label="发送"],button[aria-label="Send"],button[aria-label="Send message"]',
  )
  const editor = editors[0],
    button = buttons[0]
  const draft = editor?.textContent ?? ''
  const attachments =
    !!doc.querySelector(
      '[data-testid="remove-file"],[data-testid="remove-attachment"],[aria-label="移除附件"],[aria-label="Remove attachment"]',
    ) ||
    [...doc.querySelectorAll('input[type=file]')].some((input) => input.files?.length > 0) ||
    !!editor?.querySelector('img,[contenteditable=false]')
  // The dot page also mounts an inactive chat frame. Only skip it when
  // both the accessibility tree and browser layout mark it as inactive.
  const hasDialog = [...doc.querySelectorAll('[role=dialog],dialog[open]')].some(
    (dialog) =>
      dialog.matches('dialog[open]') ||
      dialog.getAttribute('aria-modal') !== 'false' ||
      !dialog.closest('[hidden],[inert],[aria-hidden="true"]') ||
      dialog.getClientRects().length > 0,
  )
  const busy =
    button?.getAttribute('aria-busy') === 'true' ||
    hasDialog ||
    !!doc.querySelector(
      'button[aria-label*="Stop generating" i],button[aria-label*="停止生成"],[data-testid="stop-button"]',
    )
  const ambiguous = editors.length !== 1 || buttons.length !== 1
  return {
    editor,
    button,
    blocked: !ready({
      busy,
      attachments,
      ambiguous,
      draft,
      matched: true,
      connected: true,
      confirmed: true,
      online: true,
    }),
    busy,
    attachments,
    ambiguous,
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// No chat history or model output is read. A cleared editor is only a UI acknowledgement.
export async function submit(doc, route, name, packet, canSend) {
  const win = doc.defaultView
  const matches = () =>
    doc.visibilityState === 'hidden' &&
    win.location.origin === 'https://chatgpt.com' &&
    isDotRoute(route) &&
    win.location.pathname === route &&
    !win.location.search &&
    !win.location.hash &&
    dotName(doc) === name &&
    name &&
    win.navigator.onLine
  if (!matches()) return 'blocked'
  const { editor, blocked, button } = composer(doc)
  if (
    blocked ||
    !button.disabled ||
    doc.hasFocus() ||
    !editor.getClientRects().length ||
    !button.getClientRects().length
  )
    return 'blocked'
  if (!(await canSend()) || !matches() || doc.hasFocus()) return 'blocked'
  const current = composer(doc)
  if (current.editor !== editor || current.blocked || current.button !== button || !button.disabled)
    return 'blocked'
  editor.focus({ preventScroll: true })
  if (editor.textContent !== '' || doc.activeElement !== editor || !matches()) return 'blocked'
  // The packet is one plain-text line with escaped JSON newlines, never HTML.
  const inserted = doc.execCommand('insertText', false, packet)
  if (!inserted || editor.textContent !== packet) return 'uncertain'
  for (let i = 0; i < 20; i++) {
    await wait(100)
    if (!matches() || doc.hasFocus() || editor.textContent !== packet) return 'uncertain'
    if (!button.disabled) break
  }
  if (!(await canSend())) return 'uncertain'
  const check = composer(doc)
  if (
    !matches() ||
    doc.hasFocus() ||
    check.editor !== editor ||
    check.button !== button ||
    check.ambiguous ||
    check.busy ||
    check.attachments ||
    editor.textContent !== packet ||
    button.disabled ||
    button.getAttribute('aria-disabled') === 'true'
  )
    return 'uncertain'
  button.click()
  for (let i = 0; i < 40; i++) {
    await wait(100)
    if (!matches()) return 'uncertain'
    const after = composer(doc)
    if (after.editor?.textContent === '' && (after.button?.disabled || after.busy))
      return 'submitted'
  }
  return 'uncertain'
}
