#!/usr/bin/env node
/**
 * dev-gate5.mjs — Gate 5 真实笔记问答 Sentinel 端到端验收（dev-only）。
 *
 * 环境：3180 obsidian-dev（DSH_HOME=~/.dsh-obsidian-dev）、fixtures/vault-editor/
 * Sentinel测试笔记.md（含唯一字符串 OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291）、
 * headless Chrome CDP 9222。全程真实模型（opencode-go / DeepSeek V4 Pro）。
 *
 * 三项问答：
 *  Q1 询问当前笔记（全文上下文，无需手动“加入上下文”）
 *  Q2 询问当前标题（标题覆盖范围上下文）
 *  Q3 询问选中文本（编辑模式选区上下文）
 * 每项断言：
 *  - 无需先手动点击“加入上下文”按钮（脚本不点它，历史仍证明上下文进入请求）
 *  - session.history 证明笔记内容/标记进入请求（user message 或 snapshot 注入含 sentinel）
 *  - 模型回答含 OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291（准确返回）
 *  - 回答含 [vault:...] 引用（vault/相对路径/heading，行号可获得时）
 *  - 点击来源卡片可打开并定位到对应笔记（Reader 打开 + openNote 路径一致）
 *
 * 用法：node scripts/dev-gate5.mjs
 * 证据：recovery/gate5-evidence/
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, appendFileSync, openSync, closeSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { execSync } = require('node:child_process')

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE_DIR = join(ROOT, 'recovery', 'gate5-evidence')
const ISOLATED_HOME = join(homedir(), '.dsh-obsidian-dev')
const PORT = 3180
const DEV_URL = `http://127.0.0.1:${PORT}/`
const CHROME_CDP_PORT = 9222
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const NOTE_PATH = 'Sentinel测试笔记.md'
const SENTINEL = 'OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291'
const PROVIDER = process.env.OBW_PROVIDER || 'opencode-go'
const MODEL = process.env.OBW_MODEL || 'DeepSeek V4 Pro'
const ANSWER_WAIT_MS = Number(process.env.OBW_ANSWER_WAIT || 120000)

const started = []
let ws
let msgId = 0
const pending = new Map()
const consoleMessages = []
let sessionId = ''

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
    const isolatedState = state.status === 200 && state.body.includes(fixturePath) && state.body.includes('"active":true') && state.body.includes('"allowWrite":true')
    const knownDevProcess = owner.cmdline.includes('--profile obsidian-dev') && owner.cmdline.includes('--port ' + PORT)
    if (!owner.cmdline.includes(ISOLATED_HOME) && !owner.cmdline.includes('.dsh-obsidian-dev') && !(isolatedState && knownDevProcess)) {
      throw new Error('端口 3180 被身份不明进程占用：' + owner.cmdline.slice(0, 200))
    }
    console.log('[gate5] 复用隔离测试进程 3180 (pid ' + owner.pid + ')')
    return
  }
  if (owner.running === 'unknown') {
    const r = await httpGet(DEV_URL)
    if (r.status !== 0) throw new Error('端口 3180 已有响应但 ps 被拒，无法确认 DSH_HOME，拒绝复用')
  }
  console.log('[gate5] 启动隔离服务 3180 obsidian-dev（DSH_HOME=' + ISOLATED_HOME + '）')
  const proc = spawn('dsh', ['--profile', 'obsidian-dev', '--host', '127.0.0.1', '--port', String(PORT)], {
    env: { ...process.env, DSH_HOME: ISOLATED_HOME, DSH_OBSIDIAN_DEV_INJECT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  started.push({ proc, name: 'obsidian-dev-3180' })
  const fd = openSync(join(EVIDENCE_DIR, 'server-3180.log'), 'a')
  const pump = (stream, tag) => stream.on('data', (d) => appendFileSync(fd, '[' + tag + '] ' + sanitizeLine(d.toString())))
  pump(proc.stdout, 'out'); pump(proc.stderr, 'err')
  proc.on('exit', (code, signal) => { console.log('[gate5] 3180 退出 code=' + code + ' signal=' + signal); try { closeSync(fd) } catch { /* ignore */ } })
  const deadline = Date.now() + 45000
  while (Date.now() < deadline) {
    const r = await httpGet(DEV_URL)
    if (r.status === 200 && r.body.includes('__DSH_BOOT__')) { console.log('[gate5] 3180 HTTP 200 就绪'); return }
    await sleep(800)
  }
  throw new Error('3180 启动超时')
}

async function startChrome() {
  const r = await httpGet(`http://127.0.0.1:${CHROME_CDP_PORT}/json/list`)
  if (r.status === 200) { console.log('[gate5] 复用 Chrome CDP 9222'); return }
  console.log('[gate5] 启动 headless Chrome')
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

/** CodeMirror contenteditable 选区：按文本节点建立 Range，并触发浮动工具栏接线。 */
async function selectInCodeMirror(text) {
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
    const start = point(idx); const end = point(idx + ${text.length})
    if (!start || !end) return false
    root.focus()
    const a = document.createRange(); a.setStart(start.node, start.offset); a.collapse(true)
    const b = document.createRange(); b.setStart(end.node, end.offset); b.collapse(true)
    return { start: a.getBoundingClientRect().toJSON(), end: b.getBoundingClientRect().toJSON() }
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

function historyExpr(sid) {
  return `(async () => {
    const res = await fetch('/api/session.history', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'gate5-' + Date.now() + '-' + Math.random(), method: 'session.history', payload: { sessionId: '${sid}' } })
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
        return { seq: e.event.seq, text: arr.map((c) => c.text || '').join('').slice(0, 900) }
      }),
      assistantMessages: events.filter((e) => e.event && e.event.type === 'assistant/message').map((e) => {
        const d = e.event.data || {}
        const arr = Array.isArray(d.message && d.message.content) ? d.message.content : (Array.isArray(d.content) ? d.content : [])
        return { seq: e.event.seq, turn: d.turn, text: arr.map((c) => c.text || '').join('').slice(0, 1500) }
      }),
      requestContexts: events.filter((e) => e.event && e.event.type === 'request/context').map((e) => JSON.stringify(e.event.data).slice(0, 4000)),
      requestHeaders: events.filter((e) => e.event && e.event.type === 'request/header').map((e) => JSON.stringify(e.event.data).slice(0, 12000)),
      injected: events.filter((e) => e.event && e.event.type === 'agent/inbox/spliced').map((e) => JSON.stringify(e.event.data).slice(0, 1200))
    }
  })()`
}

async function historyNow() {
  return evalJs(historyExpr(sessionId))
}

/** 每轮问答：点按钮 → 等 composer 出现提问 → 追加“请回答：文件中的唯一标记字符串是什么？并给出引用。” → 发送 → 等答案。 */
async function runQuestion(label, prepFn) {
  const out = { label, prepared: false, sent: false, answerText: '', hasSentinel: false, hasCitation: false, history: null }
  // 1) 触发提问准备（点击 Reader 的询问按钮）
  out.prepared = await prepFn()
  if (!out.prepared) return out
  // 2) 等 composer 填入提问草稿
  const qDraft = await waitFor(`(() => {
    const ta = [...document.querySelectorAll('textarea')].find((e) => !e.closest('.obw-drawer'))
    return ta && ta.value && ta.value.length > 5 ? ta.value : null
  })()`, 8000)
  if (!qDraft) return out
  out.questionDraft = qDraft.slice(0, 200)
  // 3) 在草稿末尾追加具体问题（提问已由按钮生成，用户只补具体问题）
  await evalJs(`(() => {
    const ta = [...document.querySelectorAll('textarea')].find((e) => !e.closest('.obw-drawer'))
    if (!ta) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, ta.value + '请回答：文件中的唯一标记字符串是什么？请在回答中给出该字符串并附 [vault:...] 引用。')
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await sleep(500)
  // 4) 发送
  const sendOk = await evalJs(`(() => {
    const b = [...document.querySelectorAll('button')].find((e) => /^(发送|Send|提交)/i.test((e.getAttribute('aria-label') || e.title || e.textContent || '').trim()))
    if (!b || b.disabled) return false
    const r = b.getBoundingClientRect()
    for (const t of ['mousedown', 'mouseup', 'click']) b.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10, button: 0 }))
    return true
  })()`)
  out.sent = sendOk
  if (!sendOk) return out
  // 5) 等答案：session.history 中出现含 SENTINEL 的 assistant message（权威证据，不受 Reader 抽屉内笔记内容污染）
  const ansFound = await waitFor(`(async () => {
    const h = await ${historyExpr(sessionId)}
    return (h.assistantMessages || []).some((m) => m.text.includes('${SENTINEL}')) ? true : null
  })()`, ANSWER_WAIT_MS, 2500)
  if (!ansFound) {
    out.bodyTail = (await evalJs('document.body.innerText') || '').slice(-600).replace(/\n+/g, ' | ')
    out.history = await historyNow()
    return out
  }
  out.history = await historyNow()
  // 最近一条含 Sentinel 的 assistant message 即本轮答案
  const sentinelMsgs = (out.history.assistantMessages || []).filter((m) => m.text.includes(SENTINEL))
  const lastMsg = sentinelMsgs[sentinelMsgs.length - 1]
  out.answerText = lastMsg ? lastMsg.text : ''
  out.hasSentinel = out.answerText.includes(SENTINEL)
  out.hasCitation = /\[vault:/.test(out.answerText)
  out.citationSample = (out.answerText.match(/\[vault:[^\]]+\]/) || [''])[0]
  out.turn = lastMsg ? lastMsg.turn : undefined
  return out
}

async function run() {
  const results = []
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
  }
  const evidence = { runtime: { url: DEV_URL, port: PORT, isolatedHome: ISOLATED_HOME, fixtureRoot: join(ROOT, 'fixtures', 'vault-editor'), notePath: NOTE_PATH } }
  mkdirSync(EVIDENCE_DIR, { recursive: true })

  await startServers()
  await startChrome()
  await connectCdp()
  await send('Page.navigate', { url: DEV_URL })
  await sleep(4000)

  if (await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")) {
    await evalJs(`(() => { const el = [...document.querySelectorAll('button')].find((e) => (e.textContent || '').trim() === '稍后配置'); if (el) { el.click(); return true } return false })()`)
    await sleep(1500)
  }
  check('页面就绪（无 API Key 引导阻塞）', !(await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")))

  // 新会话
  await realClick(`document.querySelector('.hHd-Xa_newSession')`)
  await sleep(2000)
  sessionId = JSON.parse((await evalJs("localStorage.getItem('dsh.sessions.current')") || '{}')).sessionId || ''
  check('活动会话存在', !!sessionId, sessionId)

  // 打开左抽屉 + 打开 sentinel 笔记
  await evalJs("(document.querySelector('.obw-toggle-left')||{}).click?.(); true")
  await sleep(600)
  const opened = await evalJs(`(() => {
    const el = [...document.querySelectorAll('.obw-drawer-left .obw-nav-file')].find((e) => (e.getAttribute('title') || '').split(' · ')[0] === ${JSON.stringify(NOTE_PATH)})
    if (el) { el.click(); return true } return false
  })()`)
  check('打开笔记 ' + NOTE_PATH, !!opened)
  await waitFor("!!document.querySelector('.obw-drawer-right')", 8000)
  await sleep(1000)

  // ── Q1：询问当前笔记 ──
  const q1 = await runQuestion('Q1-askNote', () => realClick('document.querySelector("button[aria-label=\\"询问当前笔记\\"]")'))
  check('Q1 询问当前笔记：按钮触发提问（无需手动加入上下文）', !!q1.prepared, (q1.questionDraft || '').slice(0, 80))
  check('Q1 发送成功', !!q1.sent)
  const q1Ctx = (q1.history?.requestHeaders || []).some((h) => h.includes('obsidian_context') || h.includes(SENTINEL) || h.includes('obsidian-context'))
  check('Q1 session.history 证明笔记内容进入请求（request/header.system 含 obsidian 上下文/Sentinel）', q1Ctx,
    'requestHeaders=' + (q1.history?.requestHeaders?.length ?? 0))
  check('Q1 模型准确返回 Sentinel', !!q1.hasSentinel)
  check('Q1 回答含 [vault:...] 引用', !!q1.hasCitation, q1.citationSample)
  evidence.q1 = q1
  evidence['01-q1-note'] = await screenshot('01-q1-note.png')

  // ── Q2：询问当前标题 ──
  await waitTurnIdle(sessionId, 1)
  const q2 = await runQuestion('Q2-askHeading', async () => {
    const openedMenu = await realClick('document.querySelector("button[aria-label=\\"更多操作\\"]")')
    return openedMenu && await clickByText('.obw-more-menu [role="menuitem"]', '询问当前标题')
  })
  check('Q2 询问当前标题：按钮触发提问（无需手动加入上下文）', !!q2.prepared, (q2.questionDraft || '').slice(0, 80))
  check('Q2 发送成功', !!q2.sent)
  const q2Ctx = (q2.history?.requestHeaders || []).some((h) => h.includes('obsidian_context') || h.includes(SENTINEL) || h.includes('Sentinel测试笔记'))
  check('Q2 session.history 证明标题范围内容进入请求（request/header.system）', q2Ctx,
    'requestHeaders=' + (q2.history?.requestHeaders?.length ?? 0))
  check('Q2 模型准确返回 Sentinel', !!q2.hasSentinel)
  check('Q2 回答含 [vault:...] 引用', !!q2.hasCitation, q2.citationSample)
  evidence.q2 = q2
  evidence['02-q2-heading'] = await screenshot('02-q2-heading.png')

  // ── Q3：询问选中文本（编辑模式 + 浮动工具栏） ──
  await waitTurnIdle(sessionId, 2)
  await clickByText('.obw-drawer-right .obw-mode-item', '编辑')
  await waitFor("!!document.querySelector('.obw-drawer-right .obw-cm-host .cm-editor')", 5000)
  const selResult = await selectInCodeMirror(SENTINEL)
  const selOk = !!selResult && selResult.selected === SENTINEL
  check('Q3 编辑模式 CodeMirror 选中 Sentinel 文本', !!selOk)
  await sleep(400)
  const q3Toolbar = await evalJs(`(() => {
    const el = document.querySelector('.obw-ai-toolbar[role="toolbar"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { source: el.dataset.selectionSource, visible: r.width > 0 && r.height > 0, ask: !!el.querySelector('[data-ai-operation="询问"]') }
  })()`)
  check('Q3 浮动工具栏提供“询问”入口', !!q3Toolbar?.visible && q3Toolbar.source === 'editing' && q3Toolbar.ask, JSON.stringify(q3Toolbar))
  const q3 = await runQuestion('Q3-askSelection', () => clickByText('.obw-ai-toolbar [data-ai-operation="询问"]', '询问'))
  check('Q3 询问选中文本：浮动工具栏触发提问', !!q3.prepared, (q3.questionDraft || '').slice(0, 80))
  check('Q3 发送成功', !!q3.sent)
  const q3Ctx = (q3.history?.requestHeaders || []).some((h) => h.includes('obsidian_context') || h.includes(SENTINEL))
  check('Q3 session.history 证明选中文本进入请求（request/header.system 含 Sentinel）', q3Ctx,
    'requestHeaders=' + (q3.history?.requestHeaders?.length ?? 0))
  check('Q3 模型准确返回 Sentinel', !!q3.hasSentinel)
  check('Q3 回答含 [vault:...] 引用', !!q3.hasCitation, q3.citationSample)
  evidence.q3 = q3
  evidence.q3Toolbar = q3Toolbar
  evidence['03-q3-selection'] = await screenshot('03-q3-selection.png')

  // ── 点击来源卡片可打开定位 ──
  // 在最新 assistant 消息中找到 [vault:...] 卡片（CitationsTail），点“打开”
  // （.obw-cite 卡片由 conversation.chat.turnTail 链在 chat 区渲染；Reader 抽屉内不存在该 class）
  const citeCard = await waitFor(`(() => {
    const cards = [...document.querySelectorAll('.obw-cite')]
    if (!cards.length) return null
    return cards.length
  })()`, 10000, 1000)
  if (citeCard) {
    const cardText = await evalJs(`(() => {
      const cards = [...document.querySelectorAll('.obw-cite')]
      const card = cards[cards.length - 1]
      const btn = card.querySelector('button')
      if (btn) { btn.click(); return card.textContent.slice(0, 120) }
      return null
    })()`)
    check('Q3 点击来源卡片（.obw-cite 打开按钮）', !!cardText, cardText || '')
    check('引用卡片包含 Sentinel 笔记路径', !!cardText && cardText.includes(NOTE_PATH), cardText || '')
    await sleep(1200)
  } else {
    check('Q3 点击来源卡片（.obw-cite 打开按钮）', false, '.obw-cite 未出现')
  }
  const readerNote = await evalJs(`(() => {
    const title = document.querySelector('.obw-drawer-right .obw-docbar-title')
    return title ? title.textContent : ''
  })()`)
  check('点击后 Reader 打开对应笔记（标题含 Sentinel）', readerNote.includes('Sentinel') || readerNote.includes(NOTE_PATH), readerNote)
  evidence['04-cite-open'] = await screenshot('04-cite-open.png')

  // 控制台错误筛查
  const badLines = consoleMessages.filter((m) => /loaded without registering|Failed to load plugin|Uncaught|TypeError|ReferenceError/i.test(m) && !/favicon|net::ERR_ABORTED/i.test(m))
  evidence.consoleErrorLines = badLines
  check('无未捕获异常 / 插件加载错误', badLines.length === 0, badLines.slice(0, 2).join(' ; '))

  const failed = results.filter((r) => !r.ok)
  writeFileSync(join(EVIDENCE_DIR, 'gate5.json'), JSON.stringify({ at: new Date().toISOString(), sessionId, results, evidence }, null, 2))
  console.log('SUMMARY: ' + (results.length - failed.length) + '/' + results.length + ' passed')
  console.log('EVIDENCE: ' + EVIDENCE_DIR + '/gate5.json')
  return failed.length === 0
}

async function waitTurnIdle(sid, minTurnEnds, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const h = await evalJs(historyExpr(sid))
    const turnEnds = (h.types || []).filter((t) => t === 'turn/end').length
    const c = await evalJs(`(() => {
      const b = [...document.querySelectorAll('button')].find((e) => /^(发送|Send|提交)/i.test((e.getAttribute('aria-label') || e.title || e.textContent || '').trim()))
      const ta = [...document.querySelectorAll('textarea')].find((e) => !e.closest('.obw-drawer'))
      return { sendPresent: !!b, draft: ta ? ta.value : '' }
    })()`)
    if (turnEnds >= minTurnEnds && c.sendPresent && !c.draft) return true
    await sleep(1500)
  }
  return false
}

try {
  const ok = await run()
  process.exitCode = ok ? 0 : 1
} catch (err) {
  console.error('[gate5] 致命错误: ' + (err && err.stack || err))
  process.exitCode = 1
} finally {
  for (const { proc, name } of started) {
    if (proc.exitCode !== null) continue
    console.log('[gate5] 关闭本次启动的 ' + name + ' (pid ' + proc.pid + ')')
    proc.kill('SIGTERM')
    await sleep(800)
    if (proc.exitCode === null) { try { proc.kill('SIGKILL') } catch { /* ignore */ } }
  }
  try { ws && ws.close() } catch { /* ignore */ }
}
