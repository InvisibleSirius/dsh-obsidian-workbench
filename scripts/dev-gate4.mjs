#!/usr/bin/env node
/**
 * dev-gate4.mjs — Gate 4 真实 AI 编辑端到端验收（dev-only）。
 *
 * 环境：3180 obsidian-dev（DSH_HOME=~/.dsh-obsidian-dev，加载 dsh-obsidian-workbench）、
 * fixtures/vault-editor/合同法笔记.md、headless Chrome CDP 9222。
 * 全程由真实模型（opencode-go / DeepSeek V4 Pro）调用 obsidian_propose_edit；
 * 不使用 dev-inject 注入设施。
 *
 * 流程（对应 Gate 4 的 15 步）：
 *   连接 Vault（fixture 已配置并激活）→ 打开笔记 → 编辑模式 → textarea 选区 →
 *   点击「改写」→ 指令进入 composer + session.history → 发送 →
 *   模型真实调用 obsidian_propose_edit（session.history 出现 tool call/result 证据）→
 *   建议创建时磁盘不变 → Diff 卡显示 → 拒绝（磁盘不变）→ 重新生成（第二次调用）→
 *   接受（磁盘变化）→ 撤销 AI（磁盘恢复）→ 外部修改 → 接受旧建议 → expectedHash 冲突拒绝。
 *
 * 用法：node scripts/dev-gate4.mjs
 * 日志/证据：recovery/gate4-evidence/
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync, appendFileSync, openSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { execSync } = require('node:child_process')

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE_DIR = join(ROOT, 'recovery', 'gate4-evidence')
const ISOLATED_HOME = join(homedir(), '.dsh-obsidian-dev')
const PORT = 3180
const DEV_URL = `http://127.0.0.1:${PORT}/`
const CHROME_CDP_PORT = 9222
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const FIXTURE = join(ROOT, 'fixtures', 'vault-editor', '合同法笔记.md')
const NOTE_PATH = '合同法笔记.md'
const VAULT_ID = '2230ba52a010b5c9'
const OLD_TEXT = '关于合同效力的分析。引用 [[证据分析#争议焦点]]。'
const PROVIDER = process.env.OBW_PROVIDER || 'opencode-go'
const MODEL = process.env.OBW_MODEL || 'DeepSeek V4 Pro'
const ANSWER_WAIT_MS = Number(process.env.OBW_ANSWER_WAIT || 180000)

const started = []
let ws
let msgId = 0
const pending = new Map()
const consoleMessages = []
let fixtureBaseline = null

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function sanitizeLine(s) {
  return s
    .replace(/OPENCODE_GO_API_KEY|KIMI_CODING_API_KEY|COMMANDCODE_API_KEY/gi, 'API_KEY_NAME')
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/g, 'Bearer ***REDACTED***')
    .replace(/api[_-]?key["'\s:=]+[A-Za-z0-9+/=_-]{16,}/gi, 'api_key=***REDACTED***')
}

async function httpGet(url, timeoutMs = 3000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    return { status: res.status, body: await res.text() }
  } catch {
    return { status: 0, body: '' }
  }
}

async function checkPortOwner(port) {
  let out
  try {
    out = execSync(`ps -axo pid=,command= | grep -E 'dsh|@deepseek-ai/dsh' | grep -v grep`, { encoding: 'utf8', maxBuffer: 1024 * 1024 })
      .split('\n').map((l) => l.trim()).filter(Boolean)
  } catch {
    return { running: 'unknown', pid: null, cmdline: '' }
  }
  if (!out.length) return { running: false, pid: null }
  const hit = out.find((l) => l.includes(String(port)))
  if (!hit) return { running: false, pid: null }
  return { running: true, pid: Number(hit.trim().split(/\s+/)[0]), cmdline: hit.trim() }
}

async function startServers() {
  const owner = await checkPortOwner(PORT)
  if (owner.running === true) {
    const state = await httpGet(DEV_URL + 'obsidian-workbench/state')
    const fixturePath = join(ROOT, 'fixtures', 'vault-editor')
    const isolatedState = state.status === 200 && state.body.includes(fixturePath) && state.body.includes('"activeVaultId":"' + VAULT_ID + '"') && state.body.includes('"allowWrite":true')
    const knownDevProcess = owner.cmdline.includes('--profile obsidian-dev') && owner.cmdline.includes('--port ' + PORT)
    if (!owner.cmdline.includes(ISOLATED_HOME) && !owner.cmdline.includes('.dsh-obsidian-dev') && !(isolatedState && knownDevProcess)) {
      throw new Error('端口 3180 被身份不明进程占用：' + owner.cmdline.slice(0, 200))
    }
    console.log('[gate4] 复用隔离测试进程 3180 (pid ' + owner.pid + ')')
    return
  }
  if (owner.running === 'unknown') {
    const r = await httpGet(DEV_URL)
    if (r.status !== 0) throw new Error('端口 3180 已有响应但 ps 被拒，无法确认 DSH_HOME，拒绝复用')
  }
  console.log('[gate4] 启动隔离服务 3180 obsidian-dev（DSH_HOME=' + ISOLATED_HOME + '）')
  const proc = spawn('dsh', ['--profile', 'obsidian-dev', '--host', '127.0.0.1', '--port', String(PORT)], {
    env: { ...process.env, DSH_HOME: ISOLATED_HOME, DSH_OBSIDIAN_DEV_INJECT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  started.push({ proc, name: 'obsidian-dev-3180' })
  const fd = openSync(join(EVIDENCE_DIR, 'server-3180.log'), 'a')
  const pump = (stream, tag) => stream.on('data', (d) => {
    appendFileSync(fd, '[' + tag + '] ' + sanitizeLine(d.toString()))
  })
  pump(proc.stdout, 'out'); pump(proc.stderr, 'err')
  proc.on('exit', (code, signal) => { console.log('[gate4] 3180 退出 code=' + code + ' signal=' + signal); try { closeSync(fd) } catch { /* ignore */ } })
  const deadline = Date.now() + 45000
  while (Date.now() < deadline) {
    const r = await httpGet(DEV_URL)
    if (r.status === 200 && r.body.includes('__DSH_BOOT__')) { console.log('[gate4] 3180 HTTP 200 就绪'); return }
    await sleep(800)
  }
  throw new Error('3180 启动超时')
}

async function startChrome() {
  const r = await httpGet(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`)
  if (r.status === 200) { console.log('[gate4] 复用 Chrome CDP 9222'); return }
  console.log('[gate4] 启动 headless Chrome')
  const proc = spawn(CHROME_BIN, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CHROME_CDP_PORT}`, '--user-data-dir=' + join(EVIDENCE_DIR, '.chrome-profile'),
    'about:blank',
  ], { stdio: 'ignore' })
  started.push({ proc, name: 'headless-chrome' })
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const r = await httpGet(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`)
    if (r.status === 200) return
    await sleep(500)
  }
  throw new Error('Chrome CDP 启动超时')
}

function send(method, params = {}) {
  const id = ++msgId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }
    }, 30000)
  })
}

async function connectCdp() {
  const targets = await fetch(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`).then((r) => r.json())
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('no page target')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('ws failed')) })
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message))
      else p.resolve(msg.result)
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      consoleMessages.push('[' + msg.params.type + '] ' + (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '))
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleMessages.push('[exception] ' + (msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? ''))
    }
  }
  await send('Runtime.enable')
  await send('Page.enable')
}

async function evalJs(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) throw new Error('page eval error: ' + (res.exceptionDetails.exception?.description ?? res.exceptionDetails.text))
  return res.result.value
}

async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const p = join(EVIDENCE_DIR, name)
  writeFileSync(p, Buffer.from(data, 'base64'))
  return p
}

async function waitFor(expr, timeoutMs, interval = 700) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const v = await evalJs(expr)
      if (v) return v
    } catch { /* keep polling */ }
    await sleep(interval)
  }
  return null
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

async function clickByText(selector, text) {
  return evalJs(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})]
    const el = els.find((e) => (e.textContent || '').trim() === ${JSON.stringify(text)})
    if (el) { el.click(); return true }
    return false
  })()`)
}

async function api(path, opts) {
  const r = await fetch(DEV_URL.replace(/\/$/, '') + path, opts)
  return { status: r.status, body: await r.json().catch(() => null) }
}

/** CodeMirror contenteditable 选区：按文本节点建立 Range，触发真实 selectionchange/mouseup。 */
async function selectInEditor(text) {
  const geometry = await evalJs(`(() => {
    const root = document.querySelector('.obw-drawer-right .obw-cm-host .cm-content')
    if (!root || root.getAttribute('contenteditable') !== 'true') return false
    const lines = [...root.querySelectorAll('.cm-line')]
    const entries = []
    let full = ''
    for (let li = 0; li < lines.length; li += 1) {
      const line = lines[li]
      const nodes = []
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) nodes.push(node)
      const lineText = nodes.map((n) => n.nodeValue || '').join('')
      entries.push({ start: full.length, lineText, nodes })
      full += lineText + (li < lines.length - 1 ? '\\n' : '')
    }
    const idx = full.indexOf(${JSON.stringify(text)})
    if (idx < 0) return false
    const point = (offset) => {
      for (const entry of entries) {
        const lineEnd = entry.start + entry.lineText.length
        if (offset <= lineEnd) {
          let cursor = entry.start
          for (const n of entry.nodes) {
            const end = cursor + (n.nodeValue || '').length
            if (offset <= end) return { node: n, offset: Math.max(0, offset - cursor) }
            cursor = end
          }
        }
      }
      const last = entries[entries.length - 1]?.nodes.at(-1)
      return last ? { node: last, offset: (last.nodeValue || '').length } : null
    }
    const start = point(idx)
    const end = point(idx + ${text.length})
    if (!start || !end) return false
    root.focus()
    const startRange = document.createRange(); startRange.setStart(start.node, start.offset); startRange.collapse(true)
    const endRange = document.createRange(); endRange.setStart(end.node, end.offset); endRange.collapse(true)
    return { start: startRange.getBoundingClientRect().toJSON(), end: endRange.getBoundingClientRect().toJSON() }
  })()`)
  if (!geometry) return false
  const yStart = geometry.start.top + geometry.start.height / 2
  const yEnd = geometry.end.top + geometry.end.height / 2
  const xEnd = Math.max(geometry.end.left - 1, geometry.end.left)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geometry.start.left + 1, y: yStart, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xEnd, y: yEnd, button: 'none', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xEnd, y: yEnd, button: 'left', buttons: 0, clickCount: 1 })
  return evalJs(`(() => { const sel = window.getSelection(); const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null; return { selected: sel ? sel.toString() : '', rect: range ? range.getBoundingClientRect().toJSON() : null } })()`)
}

/** composer 状态：draft 内容 + 发送按钮是否可用。 */
async function composerState() {
  return evalJs(`(() => {
    const ta = [...document.querySelectorAll('textarea')].find((e) => !e.closest('.obw-drawer'))
    const b = [...document.querySelectorAll('button')].find((e) => /^(发送|Send|提交)/i.test((e.getAttribute('aria-label') || e.title || e.textContent || '').trim()))
    return { draft: ta ? ta.value : '', sendOk: !!b && !b.disabled, sendPresent: !!b }
  })()`)
}

/** 等待历史中 turn/end 数 >= minTurnEnds 且 composer 回到空闲状态。空草稿时发送按钮本来就会禁用。 */
async function waitTurnIdle(sessionId, minTurnEnds, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const h = await evalJs(historyExpr(sessionId))
    const turnEnds = (h.types || []).filter((t) => t === 'turn/end').length
    const c = await composerState()
    if (turnEnds >= minTurnEnds && c.sendPresent && !c.draft) return true
    await sleep(1500)
  }
  return false
}

/** 等待 session.history 中 obsidian_propose_edit 调用数 >= n（每轮真实调用一次）。 */
async function waitProposeCalls(sessionId, n, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const h = await evalJs(historyExpr(sessionId))
    const calls = (h.toolEvents || []).filter((t) => t.name === 'obsidian_propose_edit' || JSON.stringify(t.args).includes('obsidian_propose_edit')).length
    if (calls >= n) return h
    await sleep(2500)
  }
  return null
}

/** 执行一轮 AI 操作：选区 → 点击操作 → 等 draft 填充 → 发送 → 等 propose_edit 调用数 +1 → 等 Proposal 卡。 */
async function runAiRound(sessionId, expectedCalls) {
  const state = { selected: false, selection: null, toolbar: null, more: false, closedByEsc: false, closedByOutside: false, draftFilled: false, draftText: '', draftNoTech: false, sent: false, toolOk: false, proposalOk: false, history: null }
  state.selection = await selectInEditor(OLD_TEXT)
  state.selected = !!state.selection && state.selection.selected === OLD_TEXT
  await sleep(400)
  state.toolbar = await evalJs(`(() => {
    const el = document.querySelector('.obw-ai-toolbar[role="toolbar"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return { visible: r.width > 0 && r.height > 0, rect: { top: r.top, left: r.left, width: r.width, height: r.height }, position: cs.position, source: el.dataset.selectionSource || '', label: el.textContent.slice(0, 80), buttons: [...el.querySelectorAll('button[data-ai-operation]')].map((b) => ({ op: b.dataset.aiOperation, disabled: b.disabled })) }
  })()`)
  await realClick('document.querySelector(".obw-ai-more-toggle")')
  state.more = !!(await waitFor("!!document.querySelector('.obw-ai-toolbar [role=menu]')", 2000))
  if (state.more) state.toolbarMoreShot = await screenshot('00-selection-toolbar-more.png')
  await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true")
  await sleep(100)
  state.closedByEsc = !(await evalJs("!!document.querySelector('.obw-ai-toolbar')"))
  state.selection = await selectInEditor(OLD_TEXT)
  await sleep(350)
  await evalJs("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 })); true")
  await sleep(100)
  state.closedByOutside = !(await evalJs("!!document.querySelector('.obw-ai-toolbar')"))
  state.selection = await selectInEditor(OLD_TEXT)
  await sleep(350)
  await clickByText('.obw-ai-toolbar [data-ai-operation="改写"]', '改写')
  const draftText = await waitFor(`(() => {
    const ta = [...document.querySelectorAll('textarea')].find((e) => !e.closest('.obw-drawer'))
    const value = ta ? ta.value : ''
    const technical = /obsidian_propose_edit|expected[_ ]?hash|old[_ ]?text|selection[_ ]?text|不要做其它无关操作/i
    return value && /^改写选中的/.test(value) && !technical.test(value) ? value : null
  })()`, 8000)
  state.draftText = draftText || ''
  state.draftFilled = !!draftText
  state.draftNoTech = !!draftText && !/obsidian_propose_edit|expected[_ ]?hash|old[_ ]?text|selection[_ ]?text/i.test(draftText)
  // 等发送按钮可用后点击
  const sendReady = await waitFor(`(() => {
    const b = [...document.querySelectorAll('button')].find((e) => /^(发送|Send|提交)/i.test((e.getAttribute('aria-label') || e.title || e.textContent || '').trim()))
    return b && !b.disabled ? true : null
  })()`, 15000)
  if (sendReady) {
    state.sent = await evalJs(`(() => {
      const b = [...document.querySelectorAll('button')].find((e) => /^(发送|Send|提交)/i.test((e.getAttribute('aria-label') || e.title || e.textContent || '').trim()))
      if (!b || b.disabled) return false
      const r = b.getBoundingClientRect()
      for (const t of ['mousedown', 'mouseup', 'click']) b.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10, button: 0 }))
      return true
    })()`)
  }
  const h = await waitProposeCalls(sessionId, expectedCalls, ANSWER_WAIT_MS)
  state.toolOk = !!h
  if (h) state.history = h
  const proposal = await waitFor("!!document.querySelector('.obw-proposal')", 30000)
  state.proposalOk = !!proposal
  return state
}

const readNote = () => readFileSync(FIXTURE, 'utf8')
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

/** session.history 拉取（浏览器内 fetch，走 RPC 信封）。 */
function historyExpr(sessionId) {
  return `(async () => {
    const res = await fetch('/api/session.history', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'gate4-' + Date.now() + '-' + Math.random(), method: 'session.history', payload: { sessionId: '${sessionId}' } })
    })
    const j = await res.json()
    if (!j.result || !j.result.ok) return { err: 'history rpc not ok' }
    const events = (j.result.value && j.result.value.events) || []
    return {
      count: events.length,
      types: events.map((e) => e.event && e.event.type).filter(Boolean),
      userMessages: events.filter((e) => e.event && e.event.type === 'user/message').map((e) => {
        const d = e.event.data || {}
        const arr = Array.isArray(d.content) ? d.content : (Array.isArray(d.message && d.message.content) ? d.message.content : [])
        return { seq: e.event.seq, text: arr.map((c) => c.text || '').join('').slice(0, 600) }
      }),
      assistantMessages: events.filter((e) => e.event && e.event.type === 'assistant/message').map((e) => {
        const d = e.event.data || {}
        const arr = Array.isArray(d.message && d.message.content) ? d.message.content : (Array.isArray(d.content) ? d.content : [])
        return { seq: e.event.seq, text: arr.map((c) => c.text || '').join('').slice(0, 600) }
      }),
      toolEvents: events.filter((e) => e.event && /^tool[/]/.test(e.event.type)).map((e) => {
        const d = e.event.data || {}
        return { type: e.event.type, seq: e.event.seq, name: d.name || (d.tool && d.tool) || '', args: JSON.stringify(d.arguments || d.args || d.input || {}).slice(0, 500) }
      })
    }
  })()`
}

async function run() {
  fixtureBaseline = readNote()
  const results = []
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
  }
  const evidence = {
    runtime: { url: DEV_URL, port: PORT, isolatedHome: ISOLATED_HOME, fixture: FIXTURE, notePath: NOTE_PATH },
    diskHashBefore: sha256(fixtureBaseline ?? ''),
  }
  mkdirSync(EVIDENCE_DIR, { recursive: true })

  await startServers()
  await startChrome()
  await connectCdp()
  await send('Page.navigate', { url: DEV_URL })
  await sleep(4000)

  // 0. 页面就绪
  if (await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")) {
    await evalJs(`(() => { const el = [...document.querySelectorAll('button')].find((e) => (e.textContent || '').trim() === '稍后配置'); if (el) { el.click(); return true } return false })()`)
    await sleep(1500)
  }
  check('页面就绪（无 API Key 引导阻塞）', !(await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")))

  // 1. Vault 连接状态（settings 已配置并激活 vault-editor）
  const state = await api('/obsidian-workbench/state')
  const vaultOk = state.body?.ok === true && (state.body?.vaults || []).some((v) => v.id === VAULT_ID && v.allowWrite)
  check('Vault 已连接（fixtures/vault-editor 授权且 allowWrite）', vaultOk, JSON.stringify((state.body?.vaults || []).map((v) => v.id + '/' + v.allowWrite)).slice(0, 160))

  // 2. 新建会话（当前会话可能已存在）
  await realClick(`document.querySelector('.hHd-Xa_newSession')`)
  await sleep(2000)
  const sessionId = JSON.parse((await evalJs("localStorage.getItem('dsh.sessions.current')") || '{}')).sessionId || ''
  check('活动会话存在', !!sessionId, sessionId)

  // 3. 打开左抽屉 → 打开笔记 → 编辑模式（等待 raw 加载 + 编辑按钮可用）
  await evalJs("(document.querySelector('.obw-toggle-left')||{}).click?.(); true")
  await sleep(600)
  check('左抽屉打开', !!(await evalJs("!!document.querySelector('.obw-drawer-left')")))
  const opened = await evalJs(`(() => {
    const el = [...document.querySelectorAll('.obw-drawer-left .obw-nav-file')].find((e) => (e.getAttribute('title') || '').split(' · ')[0] === ${JSON.stringify(NOTE_PATH)})
    if (el) { el.click(); return true } return false
  })()`)
  check('打开笔记 ' + NOTE_PATH, !!opened)
  await waitFor("!!document.querySelector('.obw-drawer-right')", 8000)
  const editReady = await waitFor(`(() => {
    const tabs = [...document.querySelectorAll('.obw-drawer-right .obw-mode-item')]
    const ed = tabs.find((t) => (t.textContent || '').trim() === '编辑')
    return ed && !ed.disabled ? true : null
  })()`, 8000)
  if (editReady) {
    await clickByText('.obw-drawer-right .obw-mode-item', '编辑')
  } else {
    // 诊断：编辑按钮为什么不可用
    const diag = await evalJs(`(() => {
      const tabs = [...document.querySelectorAll('.obw-drawer-right .obw-mode-item')]
      const ed = tabs.find((t) => (t.textContent || '').trim() === '编辑')
      return ed ? { disabled: ed.disabled, title: ed.title } : { missing: true }
    })()`)
    console.log('DEBUG 编辑 tab:', JSON.stringify(diag))
  }
  check('编辑模式 CodeMirror 出现且无 legacy textarea', !!(await waitFor("!!document.querySelector('.obw-drawer-right .obw-cm-host .cm-editor') && !!document.querySelector('.obw-drawer-right .obw-cm-host .cm-content[contenteditable=true]') && !document.querySelector('.obw-drawer-right textarea.obw-editor')", 5000)))

  // 磁盘基线
  const before = fixtureBaseline ?? readNote()
  check('磁盘基线含 OLD_TEXT', before.includes(OLD_TEXT))

  // 4. CodeMirror 选区 + 浮动工具栏 + 5. 点击「改写」→ 6. 发送 → 7. 指令入 history → 8. 模型调用 propose_edit（第一轮）
  const round1 = await runAiRound(sessionId, 1)
  check('CodeMirror 选中 OLD_TEXT', !!round1.selected)
  check('浮动 AI 工具栏可见且定位在视口', !!round1.toolbar?.visible && round1.toolbar.position === 'fixed' && round1.toolbar.rect.top >= 0 && round1.toolbar.rect.left >= 0, JSON.stringify(round1.toolbar).slice(0, 500))
  check('工具栏包含询问/改写/更多操作', ['询问', '改写', '更多'].every((op) => (round1.toolbar?.buttons || []).some((b) => b.op === op)))
  check('更多菜单可展开且 Esc/外部点击关闭', round1.more && round1.closedByEsc && round1.closedByOutside)
  check('composer 只显示自然语言意图（不含技术上下文）', !!round1.draftFilled && round1.draftNoTech && /^改写选中的/.test(round1.draftText), round1.draftText.slice(0, 160))
  check('点击发送（第一轮）', !!round1.sent)
  const userMessages1 = round1.history?.userMessages || []
  const visibleUser1 = userMessages1.some((m) => /改写选中的/.test(m.text))
  const hiddenInUser1 = userMessages1.some((m) => /obsidian_propose_edit|expected[_ ]?hash|old[_ ]?text|selection[_ ]?text/i.test(m.text))
  check('session.history user message 保留可见意图且隐藏技术字段', visibleUser1 && !hiddenInUser1, 'count=' + (round1.history?.count ?? 0))
  evidence.historyAfterSend = round1.history
  check('模型真实调用 obsidian_propose_edit（session.history tool 事件）', !!round1.toolOk)
  if (!round1.toolOk) {
    const h2 = await evalJs(historyExpr(sessionId))
    evidence.historyNoTool = h2
    console.log('DEBUG types:', JSON.stringify(h2.types))
  }

  // 9. Proposal 出现在 UI（Diff 卡），且磁盘未变
  const proposalShown = await waitFor("!!document.querySelector('.obw-proposal')", 30000)
  check('Proposal Diff 卡出现', !!proposalShown)
  const diffOk = await evalJs(`(() => {
    const p = document.querySelector('.obw-proposal')
    if (!p) return false
    return p.querySelectorAll('.obw-diff-line.obw-diff-del').length > 0 && p.querySelectorAll('.obw-diff-line.obw-diff-add').length > 0
  })()`)
  check('Diff 显示（删除行 + 新增行）', !!diffOk)
  const compactOk = await evalJs(`(() => {
    const p = document.querySelector('.obw-proposal.obw-proposal-compact')
    return !!p && !!p.querySelector('.obw-proposal-details') && !!p.querySelector('[data-proposal-action="accept"]') && !!p.querySelector('[data-proposal-action="reject"]') && !!p.querySelector('[data-proposal-action="regenerate"]')
  })()`)
  check('Proposal 为紧凑审查面板（Diff + 可展开原文 + 三操作）', !!compactOk)
  const diskDuringProposal = readNote() === before
  check('Proposal 创建时磁盘未变', diskDuringProposal)
  evidence.diskHashAfterProposal = sha256(readNote())
  evidence['01-proposal-diff'] = await screenshot('01-proposal-diff.png')

  // 10. 拒绝：磁盘不变
  await clickByText('.obw-proposal button', '拒绝')
  await sleep(800)
  check('拒绝后 UI 卡片消失', !(await evalJs("!!document.querySelector('.obw-proposal')")))
  check('拒绝后磁盘不变', readNote() === before)
  evidence.diskHashAfterReject = sha256(readNote())
  evidence['02-after-reject'] = await screenshot('02-after-reject.png')

  // 11. 等第一轮 turn 完全结束（composer 回到可发送）→ 再生成一条建议（第二轮真实调用）
  await waitTurnIdle(sessionId, 1)
  const round2 = await runAiRound(sessionId, 2)
  check('第二次真实调用 → 新 Proposal 出现', !!round2.proposalOk && !!round2.toolOk)

  // 12. 接受：磁盘变化（等第二轮 turn 结束后再操作，避免按钮被流式状态禁用）
  await waitTurnIdle(sessionId, 2)
  await clickByText('.obw-proposal button', '接受')
  let changed = false
  for (let i = 0; i < 30; i += 1) {
    if (readNote() !== before) { changed = true; break }
    await sleep(600)
  }
  check('接受后磁盘变化', changed)
  evidence.diskHashAfterAccept = sha256(readNote())
  evidence.acceptedContent = readNote().slice(0, 300)
  evidence['03-after-accept'] = await screenshot('03-after-accept.png')

  // 13. 撤销 AI：恢复
  const undoEnabled = await waitFor(`(() => {
    const b = [...document.querySelectorAll('.obw-drawer-right button')].find((e) => /^撤销 AI/.test((e.textContent || '').trim()) && !e.disabled)
    return !!b
  })()`, 8000)
  check('撤销按钮可用', !!undoEnabled)
  await clickByText('.obw-drawer-right button', '撤销 AI')
  let restored = false
  for (let i = 0; i < 30; i += 1) {
    if (readNote() === before) { restored = true; break }
    await sleep(600)
  }
  check('撤销后磁盘恢复修改前内容', restored)
  evidence.diskHashAfterUndo = sha256(readNote())
  evidence['04-after-undo'] = await screenshot('04-after-undo.png')

  // 14. 等第二轮 turn 结束 → 生成第三条建议 → 外部修改文件 → 接受 → expectedHash 冲突拒绝
  await waitTurnIdle(sessionId, 2)
  const round3 = await runAiRound(sessionId, 3)
  check('第三条 Proposal 出现（用于冲突测试）', !!round3.proposalOk && !!round3.toolOk)

  // 外部修改（模拟 Obsidian 端修改）
  const external = before.replace(OLD_TEXT, OLD_TEXT + '\n\n（外部修改：模拟 Obsidian 端编辑）')
  writeFileSync(FIXTURE, external, 'utf8')
  check('外部修改已写入（模拟 Obsidian）', readNote() === external)
  await waitTurnIdle(sessionId, 3) // 等第三轮 turn 完全结束，接受按钮可用
  await sleep(1000) // file-state 轮询（4s）发现外部变化前的缓冲区

  await clickByText('.obw-proposal button', '接受')
  await sleep(2500)
  const conflictUi = await evalJs(`(() => {
    const toast = [...document.querySelectorAll('body *')].some((e) => /应用冲突/.test(e.textContent || '') && (e.textContent || '').length < 200)
    const banner = [...document.querySelectorAll('.obw-banner-warn')].some((e) => /外部.*修改/.test(e.textContent || ''))
    const proposalStillPending = !!document.querySelector('.obw-proposal')
    return { toast, banner, proposalStillPending }
  })()`)
  check('expectedHash 不匹配 → 接受被拒（冲突提示/外部修改横幅）', !!(conflictUi?.toast || conflictUi?.banner) && !!conflictUi?.proposalStillPending, JSON.stringify(conflictUi))
  check('冲突时磁盘未被覆盖', readNote() === external)
  evidence.diskHashAfterConflict = sha256(readNote())
  evidence['05-conflict'] = await screenshot('05-conflict.png')

  // 15. 清理：拒绝残留 Proposal；恢复 fixture 内容
  await clickByText('.obw-proposal button', '拒绝')
  writeFileSync(FIXTURE, before, 'utf8')
  await sleep(800)
  check('fixture 已还原为基线内容', readNote() === before)

  // 控制台错误筛查
  const badLines = consoleMessages.filter((m) => /loaded without registering|Failed to load plugin|Uncaught|TypeError|ReferenceError/i.test(m) && !/favicon|net::ERR_ABORTED/i.test(m))
  evidence.consoleErrorLines = badLines
  check('无未捕获异常 / 插件加载错误', badLines.length === 0, badLines.slice(0, 2).join(' ; '))

  const failed = results.filter((r) => !r.ok)
  writeFileSync(join(EVIDENCE_DIR, 'gate4.json'), JSON.stringify({ at: new Date().toISOString(), sessionId, results, evidence }, null, 2))
  console.log('SUMMARY: ' + (results.length - failed.length) + '/' + results.length + ' passed')
  console.log('EVIDENCE: ' + EVIDENCE_DIR + '/gate4.json')
  return failed.length === 0
}

try {
  const ok = await run()
  process.exitCode = ok ? 0 : 1
} catch (err) {
  console.error('[gate4] 致命错误: ' + (err && err.stack || err))
  process.exitCode = 1
} finally {
  if (fixtureBaseline !== null) {
    try { writeFileSync(FIXTURE, fixtureBaseline, 'utf8') } catch (err) { console.error('[gate4] 无法还原 fixture：' + err) }
  }
  for (const { proc, name } of started) {
    if (proc.exitCode !== null) continue
    console.log('[gate4] 关闭本次启动的 ' + name + ' (pid ' + proc.pid + ')')
    proc.kill('SIGTERM')
    await sleep(800)
    if (proc.exitCode === null) { try { proc.kill('SIGKILL') } catch { /* ignore */ } }
  }
  try { ws && ws.close() } catch { /* ignore */ }
}
