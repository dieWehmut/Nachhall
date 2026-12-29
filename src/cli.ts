import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { parseExport } from './import.ts'
import { asAccount } from './identity.ts'
import { makeTransport } from './transport.ts'
import { Archive } from './store.ts'
import { createService } from './server.ts'
import { oauth } from './auth.ts'
import { callbackURL } from './address.ts'

const [command, arg, file] = process.argv.slice(2)
const dir = process.env.NACHHALL_HOME || join(homedir(), '.nachhall')
const config = join(dir, 'local.json')
const usage =
  'node src/cli.ts init <账号别名> | serve | import <会话ID> <文件.json> | status | approve <订阅ID> | revoke <订阅ID>'
function run() {
  if (command === 'init') {
    const account = asAccount(arg)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(
      config,
      JSON.stringify({ account, key: randomBytes(32).toString('base64url') }, null, 2),
      { mode: 0o600, flag: 'wx' },
    )
    console.log(
      '已初始化本机资料库。运行 npm start 启动。扩展配对码保存在 ' +
        config +
        ' 的 key 字段，请勿分享。',
    )
    return
  }
  if (!['serve', 'import', 'status', 'approve', 'revoke'].includes(command)) throw Error('usage')
  const { account, key } = JSON.parse(readFileSync(config, 'utf8'))
  asAccount(account)
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key)) throw Error('config')
  const store = new Archive(join(dir, 'archive.sqlite'))
  let serving = false
  try {
    if (command === 'import') {
      if (!file || !statSync(file).isFile() || statSync(file).size > 16 * 1024 * 1024)
        throw Error('size')
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)))
      const snap = parseExport(raw, account, arg)
      console.log(store.capture(snap))
    }
    if (command === 'approve' || command === 'revoke') {
      if (!arg || store.target(account)?.id !== arg) throw Error('target')
      if (command === 'approve') store.approve(arg)
      else store.revoke(arg)
    }
    if (command !== 'serve') {
      console.log(store.status(account))
      return
    }
    const env = process.env
    const host = env.NACHHALL_CALLBACK_HOST ?? ''
    let remote: Parameters<typeof createService>[3]
    if (env.NACHHALL_LIVE === '1') {
      callbackURL('https://' + host + '/', host)
      const auth = oauth(
        env.NACHHALL_ORIGIN ?? '',
        env.NACHHALL_ISSUER ?? '',
        env.NACHHALL_JWKS ?? '',
        env.NACHHALL_SUBJECT ?? '',
      )
      remote = { auth, host, send: makeTransport(host) }
    }
    const service = createService(store, account, key, remote)
    service.on('error', () => {
      console.error('无法启动，请检查本机 43127 端口。')
      process.exitCode = 1
    })
    service.listen(43127, '127.0.0.1', () => {
      console.log(
        'Nachhall · ' +
          account +
          ' · http://127.0.0.1:43127 · ' +
          (remote ? 'MCP 已启用，首次投递前需本机绑定' : '仅本机保存，外发关闭'),
      )
      if (remote) {
        const send = remote.send
        const tick = async () => {
          try {
            const result = await store.flush(account, send)
            if (result) console.log(new Date().toISOString(), result.state)
          } catch {
            console.error('队列暂未推进，请检查存储状态。')
          }
        }
        setInterval(tick, 5000).unref()
        void tick()
      }
    })
    serving = true
  } finally {
    if (!serving) store.db.close()
  }
}
try {
  run()
} catch (e) {
  const reason = e instanceof Error ? e.message : ''
  if (reason === 'target') console.error('请核对 status 显示的订阅 ID。')
  else if (reason === 'usage') console.error(usage)
  else if (command === 'init') console.error('初始化失败，请检查别名或已有配置。不会覆盖原配置。')
  else if (command === 'import')
    console.error('未导入。请核对资料库、ID、JSON 格式、大小及是否仅含完整文本。')
  else console.error('请检查本机配置。首次使用请先执行 init。\n' + usage)
  process.exitCode = 1
}
