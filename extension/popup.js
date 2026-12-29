const el = (id) => document.getElementById(id)
const ask = (m) => chrome.runtime.sendMessage(m)
let state,
  seq = 0
async function update(m = { kind: 'status' }) {
  const request = ++seq
  try {
    const s = await ask(m)
    if (request !== seq) return
    if (!s || s.error) throw Error()
    state = s
    const active = s.enabled || s.pending
    document.body.classList.toggle('on', s.connected)
    el('state').textContent =
      s.uncertain && s.enabled
        ? '待核对'
        : s.connected
          ? '已连接'
          : s.pending
            ? '等待登录'
            : s.enabled
              ? '等待恢复'
              : '未连接'
    el('src').textContent = s.source || '打开 AI Studio 并登录'
    el('dest').textContent = s.target || '打开 ChatGPT 并登录 dot'
    el('intro').textContent = s.connected
      ? '已锁定下方账号和 dot。'
      : '在同一浏览器中登录两个账号即可连接。'
    el('hint').textContent = s.issue || '开启后仅为有变化的对话提交消息。'
    el('metrics').hidden = !s.enabled
    el('queued').textContent = s.count
    el('sent').textContent = s.sent
    el('resolve').hidden = !(s.uncertain && s.connected)
    el('connect').disabled = !active && !s.canStart
    el('connect').textContent = active
      ? '暂停同步'
      : s.pair
        ? '连接并开启自动同步'
        : '登录并开启自动同步'
  } catch {
    el('hint').textContent = '扩展暂时不可用，请检查本机存储空间或重新加载扩展。'
  }
}
for (const side of ['source', 'target']) el(side).onclick = () => update({ kind: 'open', side })
el('connect').onclick = async () => {
  if (!state) return
  if (state.enabled || state.pending) {
    await ask({ kind: 'pause' })
    await update()
  } else await update({ kind: 'connect', pair: state.pair })
}
el('skip').onclick = () => update({ kind: 'resolve', skip: true, batch: state.batch })
el('retry').onclick = () => update({ kind: 'resolve', skip: false, batch: state.batch })
await update()
setInterval(() => update(), 2000)
