import { badge, digest, matchesPin, nextDelay, uniqueTab, isDotPath } from './core.js'
import { isDotRoute } from './dot.js'
import { enqueue } from './queue.js'
import { parseSavedURL } from './route.js'

const studio = 'https://aistudio.google.com'
const gpt = 'https://chatgpt.com'
const sourceHome = studio + '/'
const targetHome = gpt + '/dots'
const local = chrome.storage.local
const trust = local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
const get = async (key) => (await local.get(key))[key]
async function tell(id, m) {
  let timer
  try {
    return await Promise.race([
      chrome.tabs.sendMessage(id, m, { frameId: 0 }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), m.kind === 'deliver' ? 20000 : 3000)
      }),
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
const tabs = () => chrome.tabs.query({ url: [studio + '/*', gpt + '/dots*'] })
let chain = trust,
  ticket = null,
  stopped = false,
  commandEpoch = 0

function serial(fn) {
  const next = chain.then(fn)
  chain = next.catch(() => {})
  return next
}
async function probe() {
  const all = (await tabs()).filter(
    (t) =>
      t.url?.startsWith(studio + '/') ||
      (t.url?.startsWith(targetHome) && isDotPath(new URL(t.url).pathname)),
  )
  const entries = await Promise.all(
    all.map(async (tab) => {
      const value = await tell(tab.id, { kind: 'probe' })
      return { tab, value }
    }),
  )
  const sources = entries.filter((e) => e.tab.url?.startsWith(studio + '/') && e.value?.source)
  const targets = entries.filter(
    (e) => e.tab.url?.startsWith(targetHome + '/') && e.value?.target && isDotRoute(e.value.route),
  )
  const source = new Set(sources.map((e) => e.value.source)).size === 1 ? sources[0]?.value : null
  const targetId = uniqueTab(targets.map((e) => e.tab))
  const target = targetId ? targets[0].value : null
  const live = source && target ? { ...source, ...target } : null
  const conflict = (!source && sources.length > 0) || targets.length > 1
  return { all, sources, source, target, targetId, live, conflict }
}
const current = async () => {
  const { settings, halt } = await local.get(['settings', 'halt'])
  const s = settings || { enabled: false }
  return stopped || halt ? { ...s, enabled: false, pending: 0 } : s
}
async function view(p) {
  const s = await current()
  const meta = s.key ? await get(s.key) : null
  const connected = !!(s.enabled && matchesPin(s.pin, p.live))
  const warn = (await chrome.storage.session.get('warning')).warning
  const changed =
    (s.pendingSource && p.source && s.pendingSource !== p.source.source) ||
    (s.pendingRoute && p.target && s.pendingRoute !== p.target.route)
  const issue =
    s.pending > Date.now() && changed
      ? '登录过程中账号已变更，请暂停后重新连接。'
      : warn && s.enabled
        ? warn
        : meta?.uncertain && s.enabled
          ? '上次提交结果不确定，请检查 dot 后选择处理方式。'
          : p.conflict
            ? '检测到多个账号或多个 dot 页面，请只保留要连接的一组。'
            : s.enabled && p.live && !connected
              ? '账号或 dot 已变化，自动同步已暂停。'
              : s.pending > Date.now()
                ? '等待两个账号登录，准备好后会自动连接。'
                : s.enabled && !connected
                  ? '等待原账号和 dot 页面恢复。'
                  : connected
                    ? meta?.note || '已连接，等待已保存的 AI Studio 对话。'
                    : ''
  return {
    connected,
    enabled: s.enabled,
    pending: s.pending > Date.now(),
    conflict: p.conflict,
    source: p.source?.label,
    target: p.target?.target,
    issue,
    count: meta?.queue.length || 0,
    sent: meta?.sent || 0,
    uncertain: !!meta?.uncertain,
    batch: meta?.uncertain ? meta.queue[0] : null,
    canStart: !!p.live || !p.conflict,
    pair: p.live ? await digest(JSON.stringify(p.live)) : null,
  }
}
async function bind(live) {
  const key = 'queue:' + (await digest(JSON.stringify([live.source, live.route, live.target])))
  await local.set({ settings: { key, pin: live, enabled: true } })
}
async function watch(p, s) {
  await Promise.all(
    p.sources.map(({ tab, value }) =>
      tell(tab.id, {
        kind: 'watch',
        source: s.enabled && value.source === s.pin.source ? s.pin.source : null,
      }),
    ),
  )
}
async function refresh(p) {
  let s = await current()
  if (
    !stopped &&
    !s.enabled &&
    s.pending > Date.now() &&
    p.live &&
    (!s.pendingSource || s.pendingSource === p.live.source) &&
    (!s.pendingRoute || s.pendingRoute === p.live.route)
  ) {
    await bind(p.live)
    s = await current()
  }
  await watch(p, s)
  if (s.enabled && !stopped && matchesPin(s.pin, p.live) && !(await get('halt'))) await pump(s, p)
}
async function capture(m, sender) {
  const s = await current()
  const snap = m.snapshot
  if (!s.enabled || stopped || snap.account !== s.pin.source) return { stop: true }
  const tab = await chrome.tabs.get(sender.tab.id)
  const from = parseSavedURL(tab.url)
  if (from.chatId !== snap.chatId || from.url !== snap.url) return { ok: false }
  const identity = await tell(tab.id, { kind: 'probe' })
  if (identity?.source !== s.pin.source) return { stop: true }
  const key = s.key + ':' + snap.chatId
  const old = await get(key)
  const meta = (await get(s.key)) || { queue: [], sent: 0 }
  const item = enqueue(old, snap)
  if (item.state === 'same') return { ok: true }
  if (item.state === 'partial') {
    meta.note = '页面对话可能未加载完整，已保留原版本。'
    await local.set({ [s.key]: meta })
    return { ok: false }
  }
  if (old && !tab.active && old.turns.length === snap.turns.length) return { ok: false }
  if (stopped) return { stop: true }
  meta.queue.push(item.job.batch)
  meta.note = '已保存，等待投递到 dot。'
  await local.set({
    [s.key]: meta,
    [key]: item.record,
    [s.key + ':batch:' + item.job.batch]: item.job,
  })
  await chrome.storage.session.remove('warning')
  await updateBadge(meta)
  void serial(async () => refresh(await probe()))
  return { ok: true }
}
async function updateBadge(meta) {
  await chrome.action.setBadgeText({ text: meta?.uncertain ? '!' : badge(meta?.queue.length || 0) })
}
async function advance(key, meta, job) {
  const field = key + ':batch:' + job.batch
  meta.uncertain = false
  meta.sent++
  meta.failures = 0
  job.part++
  meta.next = Date.now() + 30000
  meta.note = '已点击发送，未确认送达或已读。'
  const complete = job.part === job.packets.length
  if (complete) meta.queue.shift()
  await local.set({ [key]: meta, [field]: complete ? null : job })
  if (complete) await local.remove(field)
  await updateBadge(meta)
}
async function pump(s, p) {
  const meta = await get(s.key)
  if (!meta?.queue.length || meta.uncertain || meta.next > Date.now() || stopped) return
  if (p.all.find((tab) => tab.id === p.targetId)?.active) {
    meta.note = '请将 dot 标签页留在后台，切回 AI Studio 后会自动继续。'
    await local.set({ [s.key]: meta })
    return
  }
  const job = await get(s.key + ':batch:' + meta.queue[0])
  if (!job) return
  // Persist uncertainty before dispatch. A crash across the click must never cause an automatic replay.
  meta.uncertain = true
  await local.set({ [s.key]: meta })
  if (stopped) {
    meta.uncertain = false
    await local.set({ [s.key]: meta })
    return
  }
  ticket = { id: crypto.randomUUID(), tab: p.targetId, pin: s.pin }
  let result
  try {
    result = await tell(p.targetId, {
      kind: 'deliver',
      route: s.pin.route,
      target: s.pin.target,
      ticket: ticket.id,
      packet: job.packets[job.part],
    })
  } finally {
    ticket = null
  }
  if (result === 'submitted') await advance(s.key, meta, job)
  else if (result === 'blocked') {
    meta.uncertain = false
    meta.failures = (meta.failures || 0) + 1
    meta.next = Date.now() + nextDelay(meta.failures - 1)
    meta.note = '等待 dot 空闲。请切回 AI Studio，并保留空白的 dot 输入框。'
    await local.set({ [s.key]: meta })
  }
  await updateBadge(meta)
}
async function control(m) {
  if (m.kind === 'pause') {
    await local.set({ halt: true, settings: { ...(await current()), enabled: false, pending: 0 } })
    await updateBadge(null)
  }
  let p = await probe()
  if (m.kind === 'connect' && !p.conflict) {
    if (m.epoch !== commandEpoch) return view(p)
    await local.set({ halt: false })
    if (m.epoch !== commandEpoch) {
      await local.set({ halt: true })
      return view(p)
    }
    stopped = false
    if (p.live && m.pair && m.pair === (await digest(JSON.stringify(p.live)))) await bind(p.live)
    else if (!m.pair && !p.live) {
      stopped = false
      await local.set({
        settings: {
          enabled: false,
          pending: Date.now() + 600000,
          pendingSource: p.source?.source || '',
          pendingRoute: p.target?.route || '',
        },
      })
      if (!p.all.some((t) => t.url?.startsWith(studio + '/')))
        await chrome.tabs.create({ url: sourceHome })
      if (!p.all.some((t) => t.url?.startsWith(targetHome)))
        await chrome.tabs.create({ url: targetHome })
    }
  }
  if (m.kind === 'open') {
    const existing = p.all.find((t) =>
      t.url?.startsWith(m.side === 'source' ? studio + '/' : targetHome),
    )
    if (existing) await chrome.tabs.update(existing.id, { active: true })
    else await chrome.tabs.create({ url: m.side === 'source' ? sourceHome : targetHome })
  }
  if (m.kind === 'resolve') {
    const s = await current()
    const meta = s.key && (await get(s.key))
    if (s.enabled && matchesPin(s.pin, p.live) && meta?.uncertain && m.batch === meta.queue[0]) {
      const job = await get(s.key + ':batch:' + meta.queue[0])
      if (m.skip) await advance(s.key, meta, job)
      else {
        meta.uncertain = false
        meta.next = 0
        await local.set({ [s.key]: meta })
      }
    }
  }
  if (m.kind !== 'status' && m.kind !== 'open') await refresh(p)
  return view(p)
}
async function authorize(m, sender) {
  const pending = ticket
  if (
    !pending ||
    stopped ||
    sender.tab?.id !== pending.tab ||
    m.ticket !== pending.id ||
    sender.origin !== gpt
  )
    return { allowed: false }
  const p = await probe()
  return {
    allowed:
      !stopped &&
      ticket === pending &&
      p.targetId === pending.tab &&
      p.all.find((tab) => tab.id === pending.tab)?.active === false &&
      matchesPin(pending.pin, p.live),
  }
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  const popup = sender.url === chrome.runtime.getURL('popup.html')
  if (!popup && (sender.frameId !== 0 || ![studio, gpt].includes(sender.origin))) return
  if (popup && m.kind === 'pause') {
    stopped = true
    commandEpoch++
    void local.set({ halt: true }).catch(() => {})
  }
  if (popup && m.kind === 'connect') m.epoch = commandEpoch
  // Permission checks during editor operations must not wait on the dispatch queue.
  const result =
    m.kind === 'check'
      ? authorize(m, sender)
      : serial(async () => {
          if (popup) return control(m)
          if (m.kind === 'hello') {
            const s = await current()
            if (s.enabled || s.pending > Date.now()) await refresh(await probe())
          }
          if (m.kind === 'capture' && sender.origin === studio) return capture(m, sender)
        })
  result.then(reply, async () => {
    if (m.kind === 'capture')
      await chrome.storage.session.set({
        warning: '无法保存。请检查本机扩展存储空间、对话大小和页面内容。',
      })
    reply({ error: true })
  })
  return true
})
async function cycle() {
  const s = await current()
  if (s.enabled || s.pending > Date.now()) await refresh(await probe())
}
chrome.alarms.onAlarm.addListener(() => void serial(cycle))
chrome.runtime.onStartup.addListener(() => void serial(cycle))
chrome.runtime.onInstalled.addListener(async () => {
  for (const t of await tabs())
    await chrome.scripting
      .executeScript({ target: { tabId: t.id }, files: ['bridge.js'] })
      .catch(() => {})
})
chrome.alarms.get('sync').then((alarm) => {
  if (!alarm) void chrome.alarms.create('sync', { periodInMinutes: 0.5 })
})
