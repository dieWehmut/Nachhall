const BLOCK = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
])
const SKIP = new Set([
  'script',
  'button',
  'textarea',
  'input',
  'style',
  'select',
  'option',
  'noscript',
])
export function textOf(element) {
  if (!element) return ''
  const walk = (node) => {
    if (node.nodeType === 3) return node.nodeValue || ''
    if (node.nodeType !== 1 && node.nodeType !== 11) return ''
    let tag = ''
    if (node.nodeType === 1) {
      tag = node.tagName.toLowerCase()
      if (
        SKIP.has(tag) ||
        node.matches(
          '[style*="display:none"], [style*="display: none"], .toolbar, [role=toolbar], [hidden], [aria-hidden=true], ms-thought-chunk, .ms-thought-chunk',
        )
      )
        return ''
      if (tag === 'br') return '\n'
    }
    let text = ''
    for (const child of node.childNodes) text += walk(child)
    return BLOCK.has(tag) ? '\n' + text + '\n' : text
  }
  return walk(element)
}
