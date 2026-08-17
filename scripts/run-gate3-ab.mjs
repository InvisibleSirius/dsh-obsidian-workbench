#!/usr/bin/env node
/**
 * run-gate3-ab.mjs — Gate 3 A/B 模型链自包含运行器（dev-only）。
 *
 * 一次命令完成：端口检查 → 启动 Headless Chrome（CDP 9222，若未运行）→
 * 按需启动 3280(gate3-min) 与 3180(obsidian-dev，仅 --with-plugin) →
 * 等待健康检查 → CDP 驱动真实模型测试（provider=opencode-go / model=DeepSeek V4 Pro）→
 * 收集 session.history / 插件注册 / 控制台错误证据 → finally 关闭本次启动的全部子进程。
 *
 * 约束：
 *  - 绝不触碰 3080；绝不连接真实 Vault（仅探测端口 3180/3280 是否为隔离测试进程）。
 *  - 不打印凭据；stdout 中出现的凭据仅可能来自子进程日志，脚本本身不读取/输出任何 credentials 文件。
 *  - 前置存在且身份明确的隔离进程（DSH_HOME=~/.dsh-obsidian-dev、端口匹配）可复用；
 *    身份不明进程一律报错退出，不 kill。
 *  - 所有日志写入 recovery/gate3-evidence/。
 *
 * 用法：
 *   node scripts/run-gate3-ab.mjs           # 全部：A(3280) + B(3180)
 *   node scripts/run-gate3-ab.mjs a         # 仅 A（最小 profile，无插件）
 *   node scripts/run-gate3-ab.mjs b         # 仅 B（obsidian-dev，加载插件）
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'

const require = createRequire(import.meta.url)
const { execSync } = require('node:child_process')

const ROOT = process.cwd()
const EVIDENCE_DIR = join(ROOT, 'recovery', 'gate3-evidence')
const ISOLATED_HOME = join(homedir(), '.dsh-obsidian-dev')
const CHROME_CDP_PORT = 9222
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PROVIDER = process.env.OBW_PROVIDER || 'opencode-go'
const MODEL = process.env.OBW_MODEL || 'DeepSeek V4 Pro'
const ANSWER_WAIT_MS = Number(process.env.OBW_ANSWER_WAIT || 90000)

const TARGETS = {
  a: {
    label: 'a-min-no-plugin',
    port: 3280,
    profile: 'gate3-min',
    withPlugin: false,
    check: 'A（无插件最小 profile 模型链）'
  },
  b: {
    label: 'b-with-plugin',
    port: 3180,
    profile: 'obsidian-dev',
    withPlugin: true,
    check: 'B（加载 dsh-obsidian-workbench 后模型链）'
  }
}

const which = process.argv[2] || 'all'
if (!['all', 'a', 'b'].includes(which)) {
  console.error('用法：node scripts/run-gate3-ab.mjs [all|a|b]')
  process.exit(2)
}

const started = []      // 本次启动的子进程 { proc, name }
let chromeStarted = false
const logs = { stdout: {}, stderr: {} } // port -> 行数组（内存镜像，同时刷盘）

function logStream(port, streamName, stream) {
  const file = join(EVIDENCE_DIR, `server-${port}.${streamName}.log`)
  const fd = require('node:fs').openSync(file, 'a')
  logs[streamName][port] = []
  let buf = ''
  stream.on('data', (d) => {
    buf += d.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      logs[streamName][port].push(line)
      require('node:fs').appendFileSync(fd, line + '\n')
    }
  })
  stream.on('end', () => {
    if (buf) { logs[streamName][port].push(buf); require('node:fs').appendFileSync(fd, buf + '\n') }
    try { require('node:fs').closeSync(fd) } catch { /* ignore */ }
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function httpGet(url, timeoutMs = 3000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    const body = await res.text()
    return { status: res.status, body: body.slice(0, 500) }
  } catch {
    return { status: 0, body: '' }
  }
}

function sanitizeLine(s) {
  return s
    .replace(/OPENCODE_GO_API_KEY|KIMI_CODING_API_KEY|COMMANDCODE_API_KEY/gi, 'API_KEY_NAME')
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/g, 'Bearer ***REDACTED***')
    .replace(/api[_-]?key["'\s:=]+[A-Za-z0-9+/=_-]{16,}/gi, 'api_key=***REDACTED***')
}

async function checkPortOwner(port) {
  let out
  try {
    out = execSync(`ps -axo pid=,command= | grep -E 'dsh|@deepseek-ai/dsh' | grep -v grep`, {
      encoding: 'utf8', maxBuffer: 1024 * 1024
    }).split('\n').map((l) => l.trim()).filter(Boolean)
  } catch {
    return { running: 'unknown', pid: null, cmdline: '' } // ps 被沙箱拒绝 → 身份不可知
  }
  if (out.length === 0) return { running: false, pid: null }
  const hit = out.find((l) => l.includes(String(port)))
  if (!hit) return { running: false, pid: null }
  const pid = Number(hit.trim().split(/\s+/)[0])
  return { running: true, pid, cmdline: hit.trim() }
}

async function portResponds(port) {
  const r = await httpGet(`http://127.0.0.1:${port}/`)
  return r.status !== 0
}

async function startIsolatedServer(port, profile, label) {
  const state = { reused: false, pid: null, cmdline: '' }
  const owner = await checkPortOwner(port)
  if (owner.running === true) {
    const cmd = owner.cmdline
    if (!cmd.includes(ISOLATED_HOME) && !cmd.includes('.dsh-obsidian-dev')) {
      throw new Error(`端口 ${port} 被身份不明的进程占用（pid ${owner.pid}），拒绝继续：${cmd.slice(0, 200)}`)
    }
    if (!cmd.includes(`--port ${port}`) && !cmd.includes(`--port=${port}`)) {
      throw new Error(`端口 ${port} 的疑似隔离进程命令行不含 --port ${port}，拒绝复用：${cmd.slice(0, 200)}`)
    }
    console.log(`[runner] 复用已存在的隔离测试进程（${label}, pid ${owner.pid}）`)
    state.reused = true
    state.pid = owner.pid
    state.cmdline = cmd
    return state
  }
  if (owner.running === 'unknown' && await portResponds(port)) {
    // ps 不可用且端口有响应 → 无法证明是隔离进程，安全起见拒绝复用/触碰
    throw new Error(`端口 ${port} 已有进程响应，但 ps 被沙箱拒绝、无法确认其 DSH_HOME 身份，拒绝复用（不得触碰身份不明进程）`)
  }
  console.log(`[runner] 启动隔离服务 ${label}（port ${port}, DSH_HOME=${ISOLATED_HOME}）`)
  const env = {
    ...process.env,
    DSH_HOME: ISOLATED_HOME,
    DSH_OBSIDIAN_DEV_INJECT: port === 3180 ? '1' : '0'
  }
  const proc = spawn('dsh', ['--profile', profile, '--host', '127.0.0.1', '--port', String(port)], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false
  })
  started.push({ proc, name: label })
  state.pid = proc.pid
  logStream(port, 'stdout', proc.stdout)
  logStream(port, 'stderr', proc.stderr)
  proc.on('exit', (code, signal) => {
    console.log(`[runner] 子进程 ${label}（pid ${proc.pid}）退出 code=${code} signal=${signal}`)
    proc.exitInfo = { code, signal }
  })
  return state
}

async function waitHealthy(port, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const r = await httpGet(`http://127.0.0.1:${port}/`)
    if (r.status === 200 && r.body.includes('__DSH_BOOT__')) {
      console.log(`[runner] ${port} HTTP 200（__DSH_BOOT__ 就绪）`)
      return true
    }
    await sleep(800)
  }
  return false
}

async function startChrome() {
  const r = await httpGet(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`)
  if (r.status === 200) {
    console.log('[runner] 复用已存在的 Chrome CDP（9222）')
    return false
  }
  console.log('[runner] 启动 Headless Chrome（CDP 9222）')
  const proc = spawn(CHROME_BIN, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CHROME_CDP_PORT}`, '--user-data-dir=' + join(EVIDENCE_DIR, '.chrome-profile'),
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  started.push({ proc, name: 'headless-chrome' })
  logStream('chrome', 'stdout', proc.stdout)
  logStream('chrome', 'stderr', proc.stderr)
  chromeStarted = true
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const r = await httpGet(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`)
    if (r.status === 200) return true
    await sleep(500)
  }
  throw new Error('Chrome CDP 启动超时（9222 无响应）')
}

/* ------------------------- CDP 浏览器驱动 ------------------------- */
let ws
let msgId = 0
const pending = new Map()
const consoleMessages = []

function send(method, params = {}) {
  const id = ++msgId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        reject(new Error('CDP timeout: ' + method))
      }
    }, 25000)
  })
}

async function connectCdp() {
  const targets = await fetch(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`).then((r) => r.json())
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('无 page target：Chrome CDP 未运行')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('ws connect failed'))
  })
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message))
      else p.resolve(msg.result)
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
      consoleMessages.push(`[${msg.params.type}] ${args}`)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleMessages.push('[exception] ' + (msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? ''))
    }
  }
  await send('Runtime.enable')
  await send('Page.enable')
}

async function evalJs(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) {
    throw new Error('page eval error: ' + (res.exceptionDetails.exception?.description ?? res.exceptionDetails.text))
  }
  return res.result.value
}

async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const p = join(EVIDENCE_DIR, name)
  writeFileSync(p, Buffer.from(data, 'base64'))
  return p
}

const realClick = (selExpr) => evalJs(`(() => {
  const el = ${selExpr}
  if (!el) return false
  const r = el.getBoundingClientRect()
  for (const t of ['mousedown', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 }))
  }
  return true
})()`)

async function waitFor(expr, timeoutMs, interval = 700) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await evalJs(expr)
    if (v) return v
    await sleep(interval)
  }
  return null
}

/* ------------------------- Gate 单跑流程 ------------------------- */
async function runGate(target) {
  const { label, port, withPlugin, check } = target
  console.log(`\n===== Gate 3${withPlugin ? 'B' : 'A'}：${check} =====`)
  const results = []
  const evidence = {
    at: new Date().toISOString(), label,
    url: `http://127.0.0.1:${port}/`,
    provider: PROVIDER, model: MODEL,
    dshHome: ISOLATED_HOME
  }
  const checkFn = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
  }

  // 健康检查
  const healthy = await waitHealthy(port)
  checkFn('服务 HTTP 200（__DSH_BOOT__ 就绪）', healthy)
  if (!healthy) {
    evidence.noBoot = true
    evidence.stdoutTail = (logs.stdout[port] || []).slice(-40).map(sanitizeLine)
    evidence.stderrTail = (logs.stderr[port] || []).slice(-40).map(sanitizeLine)
    return finish(label, results, evidence, false)
  }

  // 重置控制台收集
  consoleMessages.length = 0
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/` })
  await sleep(4000)

  // 跳过 API Key 引导
  if (await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")) {
    await evalJs(`(() => { const el = [...document.querySelectorAll('button')].find((e) => (e.textContent || '').trim() === '稍后配置'); if (el) { el.click(); return true } return false })()`)
    await sleep(1500)
  }
  checkFn('页面就绪（无 API Key 引导阻塞）', !(await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")))

  // 插件 client 注册证据（来自 __DSH_BOOT__.entries）
  const bootEntries = await evalJs('(window.__DSH_BOOT__ && Array.isArray(window.__DSH_BOOT__.entries) ? window.__DSH_BOOT__.entries.map(e => e.id) : [])') || []
  evidence.bootEntries = bootEntries
  const obwEntry = bootEntries.find((e) => String(e).includes('dsh-obsidian-workbench'))
  if (withPlugin) {
    checkFn('dsh-obsidian-workbench client 注册成功（__DSH_BOOT__.entries）', !!obwEntry, obwEntry || '未找到')
    const mounted = await waitFor("!!document.querySelector('.obw-toggle') || !!document.querySelector('.obw-drawer')", 8000)
    checkFn('工作台 UI 已挂载（.obw-toggle/.obw-drawer 出现在 DOM）', !!mounted)
    // host 端点存活
    const health = await evalJs(`fetch('/obsidian-workbench/health').then(r => r.json()).catch(e => ({ err: String(e) }))`)
    checkFn('host /obsidian-workbench/health 响应 ok', !!(health && health.ok === true), JSON.stringify(health).slice(0, 160))
  }

  // 新建会话
  await realClick(`document.querySelector('.hHd-Xa_newSession')`)
  await sleep(2500)
  const sessionId = JSON.parse((await evalJs("localStorage.getItem('dsh.sessions.current')") || '{}')).sessionId || ''
  evidence.sessionId = sessionId
  checkFn('会话已创建（sessions.current 存在）', !!sessionId, sessionId)

  // 显式模型选择
  const triggerShown = await waitFor("!!document.querySelector('._7KE1Ra_trigger')", 8000)
  checkFn('模型选择器出现在 composer', !!triggerShown)
  if (triggerShown) {
    await realClick(`document.querySelector('._7KE1Ra_trigger')`)
    await sleep(1000)
    await realClick(`[...document.querySelectorAll('button[role=menuitem]')].find((e) => (e.textContent || '').includes('模型'))`)
    await sleep(1200)
    const picked = await evalJs(`(() => {
      const group = [...document.querySelectorAll('section[role=group]')].find((s) => (s.getAttribute('aria-labelledby') || '').includes('${PROVIDER}'))
      if (!group) return false
      const opt = [...group.querySelectorAll('button[role=menuitemradio]')].find((b) => (b.getAttribute('title') || '').trim() === '${MODEL}')
      if (!opt) return false
      const r = opt.getBoundingClientRect()
      for (const t of ['mousedown', 'mouseup', 'click']) opt.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10, button: 0 }))
      return true
    })()`)
    await sleep(1000)
    const labelNow = await evalJs("document.querySelector('._7KE1Ra_triggerLabel')?.textContent?.trim() || ''")
    checkFn('显式选中 provider=' + PROVIDER + ' model=' + MODEL, !!picked, 'trigger label=' + labelNow)
  }

  // 发送 1+1=？
  const typed = await evalJs(`(() => {
    const ta = document.querySelector('textarea.uV2eYG_input')
    if (!ta) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, '1+1=？')
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  checkFn('输入框写入 1+1=？', !!typed)
  await sleep(600)
  const sendState = await evalJs(`(() => {
    const b = document.querySelector('button.uV2eYG_primary')
    return b ? { present: true, disabled: b.disabled } : { present: false }
  })()`)
  checkFn('发送按钮可用', !!sendState && sendState.present && !sendState.disabled, JSON.stringify(sendState))
  if (sendState && sendState.present && !sendState.disabled) {
    await realClick(`document.querySelector('button.uV2eYG_primary')`)
    checkFn('点击发送', true)
  } else {
    checkFn('点击发送', false, '按钮不可用，未点击')
  }

  // 等待真实 assistant 消息
  const answer = await waitFor(`(() => {
    const els = [...document.querySelectorAll('body *')]
    return els.some((e) => e.children.length === 0 && /^\\s*2\\s*[.。!！]?\\s*$/.test((e.textContent || '').trim())) || els.some((e) => /1\\s*[+＋]\\s*1\\s*[=＝]\\s*2/.test(e.textContent || ''))
  })()`, ANSWER_WAIT_MS, 1000)
  checkFn('真实 assistant 消息出现（1+1=2）', !!answer)
  if (!answer) {
    const tail = (await evalJs('document.body.innerText') || '').slice(-900).replace(/\n+/g, ' | ')
    console.log('NO ANSWER. body tail: ' + tail)
    evidence.noAnswerTail = tail
  }

  // session.history 证据（user message + assistant message）
  // 注意：DOM 出现答案时 assistant/message 可能尚未落盘（仍在流式 chunk），轮询直到提交或超时
  if (sessionId) {
    const historyExpr = `(async () => {
      const res = await fetch('/api/session.history', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId: 'gate3-' + Date.now() + '-' + Math.random(), method: 'session.history', payload: { sessionId: '${sessionId}' } })
      })
      const j = await res.json()
      if (!j.result || !j.result.ok) return { err: 'history rpc not ok' }
      const events = (j.result.value && j.result.value.events) || []
      return {
        count: events.length,
        types: events.map((e) => e.event && e.event.type).filter(Boolean),
        userMessages: events.filter((e) => e.event && e.event.type === 'user/message').map((e) => {
          const d = e.event.data || {}
          const text = Array.isArray(d.content) ? d.content.map((c) => c.text || '').join('') : (d.text || '')
          return { seq: e.event.seq, text: String(text).slice(0, 200) }
        }),
        assistantMessages: events.filter((e) => e.event && e.event.type === 'assistant/message').map((e) => {
          const d = e.event.data || {}
          const src = Array.isArray(d.message && d.message.content) ? d.message.content : (d.content || [])
          const text = Array.isArray(src) ? src.map((c) => c.text || '').join('') : (d.text || '')
          return { seq: e.event.seq, text: String(text).slice(0, 300) }
        }),
        rawTail: events.slice(-8).map((e) => ({ type: e.event && e.event.type, data: JSON.stringify(e.event && e.event.data).slice(0, 400) }))
      }
    })()`
    let history = null
    try {
      const deadline = Date.now() + 45000
      while (Date.now() < deadline) {
        history = await evalJs(historyExpr)
        const hasUser = (history && history.userMessages || []).some((m) => m.text.includes('1+1'))
        const hasAssistant = (history && history.assistantMessages || []).some((m) =>
          /1\s*[+＋]\s*1\s*[=＝]\s*2/.test(m.text) || /^\s*2\s*[.。!！]?\s*$/.test(m.text.trim()))
        if (hasUser && hasAssistant) break
        await sleep(1500)
      }
      evidence.sessionHistory = history
      const um = (history && history.userMessages || []).filter((m) => m.text.includes('1+1'))
      checkFn('session.history 存在真实 user message（1+1=？）', !!um.length,
        um.length ? `seq=${um[0].seq}` : `history=${JSON.stringify(history).slice(0, 200)}`)
      const am = (history && history.assistantMessages || []).filter((m) => /1\s*[+＋]\s*1\s*[=＝]\s*2/.test(m.text) || /^\s*2\s*[.。!！]?\s*$/.test(m.text.trim()))
      checkFn('session.history 存在真实 assistant message（1+1=2）', !!am.length,
        am.length ? `seq=${am[0].seq} text=${am[0].text.slice(0, 120)}` : `assistant=${JSON.stringify((history && history.assistantMessages || []).slice(-2)).slice(0, 200)}`)
    } catch (err) {
      checkFn('session.history 存在真实 user/assistant message', false, '读取失败: ' + err.message)
      evidence.historyError = String(err.message)
    }
  }

  // 控制台错误筛查
  const badLines = consoleMessages.filter((m) =>
    /loaded without registering|Failed to load plugin|Uncaught|TypeError|ReferenceError/i.test(m) && !/favicon|net::ERR_ABORTED/i.test(m))
  evidence.consoleErrorLines = badLines
  evidence.consoleMessages = consoleMessages.slice(0, 100)
  checkFn('无 "loaded without registering" / "Failed to load plugins" / 未捕获异常', badLines.length === 0,
    badLines.length ? badLines.slice(0, 3).join(' ; ') : '')

  // 进程存活
  const owner = await checkPortOwner(port)
  let alive
  if (owner.running === true) alive = true
  else if (owner.running === false) alive = false
  else {
    // ps 不可用 → 用 HTTP 响应近似判断（进程异常退出后端口必然无响应）
    alive = await portResponds(port)
  }
  checkFn('服务进程仍存活（未异常退出）', alive, alive ? `port=${port} 响应正常` : '端口已无响应（进程退出）')
  evidence.processAlive = alive

  evidence.screenshot = await screenshot(label + '.png')
  const failed = results.filter((r) => !r.ok)
  return finish(label, results, evidence, failed.length === 0)
}

function finish(label, results, evidence, passed) {
  const summary = { at: new Date().toISOString(), label, results, evidence, passed }
  writeFileSync(join(EVIDENCE_DIR, label + '.json'), JSON.stringify(summary, null, 2))
  console.log(`SUMMARY ${label}: ${results.filter((r) => r.ok).length}/${results.length} passed`)
  console.log('EVIDENCE: ' + EVIDENCE_DIR + '/' + label + '.json')
  return { label, passed, results }
}

/* ------------------------- 主流程 ------------------------- */
async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const runLog = join(EVIDENCE_DIR, 'runner.log')
  require('node:fs').writeFileSync(runLog, `RUNNER START ${new Date().toISOString()} args=${JSON.stringify(process.argv.slice(2))}\n`)

  // 1. 端口检查
  const aOwner = await checkPortOwner(3280)
  const bOwner = await checkPortOwner(3180)
  const fmt = (o) => o.running === true ? `占(pid ${o.pid})` : (o.running === false ? '空闲' : '未知(ps 被拒)')
  console.log(`[runner] 端口占用：3280=${fmt(aOwner)} 3180=${fmt(bOwner)} 3080=生产（不检查、不触碰）`)
  if (aOwner.running === true && !aOwner.cmdline.includes(ISOLATED_HOME) && !aOwner.cmdline.includes('.dsh-obsidian-dev')) {
    throw new Error('端口 3280 被身份不明进程占用：' + aOwner.cmdline.slice(0, 200))
  }
  if (bOwner.running === true && !bOwner.cmdline.includes(ISOLATED_HOME) && !bOwner.cmdline.includes('.dsh-obsidian-dev')) {
    throw new Error('端口 3180 被身份不明进程占用：' + bOwner.cmdline.slice(0, 200))
  }

  const runList = which === 'all' ? ['a', 'b'] : [which]
  const outcomes = []
  const reuse = {} // port -> state，供存活检查对比 pid

  try {
    await startChrome()
    await connectCdp()
    if (runList.includes('a')) {
      reuse[3280] = await startIsolatedServer(3280, 'gate3-min', 'gate3-min(3280)')
      outcomes.push(await runGate(TARGETS.a))
    }
    if (runList.includes('b')) {
      reuse[3180] = await startIsolatedServer(3180, 'obsidian-dev', 'obsidian-dev(3180)')
      outcomes.push(await runGate(TARGETS.b))
    }

    // 对比报告
    if (outcomes.length === 2) {
      const [ra, rb] = outcomes
      const report = {
        at: new Date().toISOString(),
        a: { label: ra.label, passed: ra.passed, results: ra.results },
        b: { label: rb.label, passed: rb.passed, results: rb.results },
        conclusion: (ra.passed && rb.passed)
          ? 'A/B 均通过：加载 dsh-obsidian-workbench 不影响模型链。'
          : (ra.passed ? 'A 通过而 B 失败：插件加载破坏了模型链，需排查插件 client 注册/host 初始化/session 订阅。' : 'A 未通过：先修基础模型链。')
      }
      writeFileSync(join(EVIDENCE_DIR, 'ab-comparison.json'), JSON.stringify(report, null, 2))
      console.log('\n===== A/B 对比 =====')
      console.log('A(' + ra.label + '): ' + (ra.passed ? 'PASS' : 'FAIL'))
      console.log('B(' + rb.label + '): ' + (rb.passed ? 'PASS' : 'FAIL'))
      console.log('CONCLUSION: ' + report.conclusion)
      console.log('EVIDENCE: ' + EVIDENCE_DIR + '/ab-comparison.json')
    }
    return outcomes.every((o) => o.passed)
  } finally {
    // 关闭本次启动的子进程（顺序：先 dsh 后 chrome）；复用/未知身份的进程绝不触碰
    for (const { proc, name } of started) {
      if (proc.exitCode !== null || proc.exitInfo) continue
      console.log(`[runner] 关闭本次启动的 ${name}（pid ${proc.pid}）`)
      proc.kill('SIGTERM')
      await sleep(800)
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL') } catch { /* ignore */ }
      }
    }
    try { ws && ws.close() } catch { /* ignore */ }
    require('node:fs').appendFileSync(runLog, `RUNNER END ${new Date().toISOString()}\n`)
  }
}

try {
  const ok = await main()
  process.exitCode = ok ? 0 : 1
} catch (err) {
  console.error('[runner] 致命错误: ' + (err && err.stack || err))
  process.exitCode = 1
}
