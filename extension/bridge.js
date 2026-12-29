// Runs in an isolated world. No cookies, credentials, network requests or page history.
if (!globalThis.nachhallInstalled) {
  globalThis.nachhallInstalled = true
  const studio = location.origin === 'https://aistudio.google.com'
  const load = (name) => import(chrome.runtime.getURL(name + '.js'))
  const api = load(studio ? 'extract' : 'dot')
  let observing = false,
    epoch = 0
  let remembered = '',
    changedAt = 0,
    stored = '',
    pause = 0
  async function identify() {
    const a = await api
    if (studio) {
      const label = a.sourceIdentity(document)
      if (!label) return null
      const key = await (await load('core')).digest(label)
      return {
        source: key,
        label: label.includes('@')
          ? label.slice(0, 2) + '…@' + label.split('@').at(-1)
          : 'Google · ' + key.slice(0, 6),
      }
    }
    if (!a.isDotRoute(location.pathname) || location.search || location.hash) return null
    const target = a.dotName(document)
    return target && a.composer(document).editor ? { target, route: location.pathname } : null
  }
  async function tick(run) {
    if (run !== epoch) return
    if (!observing || !chrome.runtime?.id) return
    try {
      const source = await identify()
      if (run !== epoch) return
      if (!source || source.source !== observing) {
        observing = false
        return
      }
      const s = (await api).extract(document, location.href, source.source)
      const signature = JSON.stringify(s)
      if (signature !== remembered) {
        remembered = signature
        changedAt = Date.now()
      }
      if (signature !== stored && Date.now() - changedAt >= 6000) {
        if ((await identify())?.source !== s.account || run !== epoch) {
          if (run === epoch) observing = false
          return
        }
        const reply = await chrome.runtime.sendMessage({ kind: 'capture', snapshot: s })
        if (run !== epoch) return
        if (reply?.ok) stored = signature
        if (reply?.stop) observing = false
      }
    } catch {
      remembered = ''
    }
    if (observing && run === epoch) pause = setTimeout(() => tick(run), 3000)
  }
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return
    async function receive() {
      if (m.kind === 'probe') return await identify()
      if (m.kind === 'watch' && studio) {
        if (!m.source) {
          epoch++
          clearTimeout(pause)
          observing = false
          stored = remembered = ''
        } else if (observing !== m.source) {
          clearTimeout(pause)
          observing = m.source
          stored = remembered = ''
          void tick(++epoch)
        }
        return true
      }
      if (m.kind === 'deliver' && !studio) {
        return (await api).submit(document, m.route, m.target, m.packet, async () => {
          return (
            (await chrome.runtime.sendMessage({ kind: 'check', ticket: m.ticket }))?.allowed ===
            true
          )
        })
      }
    }
    receive().then(reply, () => reply(null))
    return true
  })
  chrome.runtime.sendMessage({ kind: 'hello' }).catch(() => {})
}
