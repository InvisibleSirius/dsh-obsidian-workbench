#!/usr/bin/env node
/**
 * dev-cdp.mjs — headless Chrome CDP 探测/验证工具（Gate 2/4/5 浏览器验收用，dev-only）。
 * 用法：
 *   node scripts/dev-cdp.mjs probe [url]
 *   node scripts/dev-cdp.mjs verify-proposal
 * 依赖：Chrome headless 已带 --remote-debugging-port=9222 启动（受管 Job）。
 */
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CDP_BASE = 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const EVIDENCE_DIR = process.env.OBW_EVIDENCE_DIR || 'recovery/browser-evidence'

let ws
let msgId = 0
const pending = new Map()
const events = new Map()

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
    }, 15000)
  })
}

function once(method, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const list = events.get(method) ?? []
    list.push(resolve)
    events.set(method, list)
    setTimeout(() => reject(new Error('event timeout: ' + method)), timeoutMs)
  })
}

async function connect() {
  const targets = await fetch(CDP_BASE + '/json/list').then((r) => r.json())
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('no page target; Chrome CDP not running on 9222')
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
    } else if (msg.method) {
      const list = events.get(msg.method) ?? []
      events.set(msg.method, [])
      for (const r of list) r(msg.params)
    }
  }
  await send('Runtime.enable')
  await send('Page.enable')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function evalJs(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) {
    throw new Error('page eval error: ' + JSON.stringify(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text))
  }
  return res.result.value
}

async function navigate(url) {
  await send('Page.navigate', { url })
  await sleep(2500)
}

async function screenshot(name) {
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const p = join(EVIDENCE_DIR, name)
  writeFileSync(p, Buffer.from(data, 'base64'))
  return p
}

async function probe() {
  await navigate(DEV_URL)
  console.log('URL:', await evalJs('location.href'))
  console.log('TITLE:', await evalJs('document.title'))
  const info = await evalJs(`(() => {
    const out = { buttons: [], links: [] }
    document.querySelectorAll('button').forEach((b) => {
      out.buttons.push({ t: (b.textContent || '').slice(0, 30), title: b.title || '', cls: (b.className || '').toString().slice(0, 60) })
    })
    document.querySelectorAll('a').forEach((a) => out.links.push({ h: a.href.slice(0, 120), t: (a.textContent || '').slice(0, 30) }))
    out.bodyLen = document.body ? document.body.innerHTML.length : 0
    return out
  })()`)
  console.log('BODY HTML length:', info.bodyLen)
  console.log('BUTTONS:', JSON.stringify(info.buttons.slice(0, 40), null, 1))
  console.log('LINKS:', JSON.stringify(info.links.slice(0, 20), null, 1))
  const p = await screenshot('probe.png')
  console.log('SCREENSHOT:', p)
}

async function inspect() {
  console.log('URL:', await evalJs('location.href'))
  console.log('sessions.current:', await evalJs("localStorage.getItem('dsh.sessions.current')"))
  console.log('view:', (await evalJs("localStorage.getItem('dsh.workspace.view.v5')") || '').slice(0, 200))
  console.log('drawer-left present:', await evalJs("!!document.querySelector('.obw-drawer-left')"))
  console.log('drawer-right present:', await evalJs("!!document.querySelector('.obw-drawer-right')"))
  await evalJs("(document.querySelector('.obw-toggle-left')||{}).click?.(); true")
  await sleep(800)
  console.log('drawer-left after toggle:', await evalJs("!!document.querySelector('.obw-drawer-left')"))
  console.log('drawer-left html:', (await evalJs("document.querySelector('.obw-drawer-left')?.outerHTML.slice(0,3500)") || 'NONE'))
  const p = await screenshot('inspect.png')
  console.log('SCREENSHOT:', p)
}

async function waitFor(expr, timeoutMs = 8000, interval = 300) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await evalJs(expr)
    if (v) return v
    await sleep(interval)
  }
  return null
}

async function clickByText(selector, text) {
  return evalJs(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})]
    const el = els.find((e) => (e.textContent || '').trim() === ${JSON.stringify(text)})
    if (el) { el.click(); return true }
    return false
  })()`)
}

const DEV_API = 'http://127.0.0.1:3180'
const FIXTURE = join(fileURLToPath(new URL('..', import.meta.url)), 'fixtures', 'vault-editor', '合同法笔记.md')
const NOTE_PATH = '合同法笔记.md'
const VAULT_ID = '2230ba52a010b5c9'
const OLD_TEXT = '关于合同效力的分析。引用 [[证据分析#争议焦点]]。'
const NEW_TEXT = '关于合同效力的分析（AI 改写验证）。引用 [[证据分析#争议焦点]]。'

async function api(path, opts) {
  const r = await fetch(DEV_API + path, opts)
  return { status: r.status, body: await r.json().catch(() => null) }
}

function readNote() {
  return readFileSync(FIXTURE, 'utf8')
}

async function verifyProposal() {
  const results = []
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
  }
  const evidence = {}
  mkdirSync(EVIDENCE_DIR, { recursive: true })

  await navigate(DEV_URL)
  const sessionRaw = await evalJs("localStorage.getItem('dsh.sessions.current')")
  const sessionId = sessionRaw ? JSON.parse(sessionRaw).sessionId : ''
  check('读取活动会话 ID', !!sessionId, sessionId)

  // 打开左抽屉 → 打开笔记 → 等待 right drawer
  await evalJs("(document.querySelector('.obw-toggle-left')||{}).click?.(); true")
  await sleep(500)
  check('左抽屉打开', !!(await evalJs("!!document.querySelector('.obw-drawer-left')")))
  const opened = await evalJs(`(() => {
    const el = [...document.querySelectorAll('.obw-drawer-left .obw-row.obw-file')].find((e) => (e.getAttribute('title') || '') === ${JSON.stringify(NOTE_PATH)})
    if (el) { el.click(); return true } return false
  })()`)
  check('点击打开笔记 ' + NOTE_PATH, opened)
  await sleep(1200)
  check('右抽屉（Reader）出现', !!(await waitFor("!!document.querySelector('.obw-drawer-right')", 8000)))

  // 点击“加入上下文”→ InputButton 消费 → activeSessionId 记录 + 上下文 chip
  await clickByText('button.obw-btn', '加入上下文')
  const chip = await waitFor(`(() => {
    const bs = [...document.querySelectorAll('button[title^="打开 Obsidian 笔记导航"]')]
    return bs.some((b) => /（[0-9]+ 段上下文待注入）/.test(b.title))
  })()`, 6000)
  check('“加入上下文”被 session scope 消费（chip 计数>0）', !!chip)
  if (!chip) {
    console.log('DEBUG titles:', JSON.stringify(await evalJs(`[...document.querySelectorAll('button[title^="打开 Obsidian 笔记导航"]')].map((b) => b.title)`)))
    const ctx = await api('/obsidian-workbench/context?session=' + encodeURIComponent(sessionId))
    console.log('DEBUG context entries:', ctx.status, ctx.body?.entries?.length)
  }

  // 进入编辑模式（写授权已配置：writeMode=ask + allowWrite）
  await clickByText('.obw-drawer-right .obw-tab', '编辑')
  check('编辑模式 textarea 出现', !!(await waitFor("!!document.querySelector('.obw-drawer-right textarea.obw-editor')", 5000)))

  // 取当前文件 hash
  const raw = await api('/obsidian-workbench/note-raw?vault=' + encodeURIComponent(VAULT_ID) + '&path=' + encodeURIComponent(NOTE_PATH))
  const contentHash = raw.body?.contentHash ?? ''
  check('note-raw 取 contentHash', !!contentHash)
  const before = readNote()
  check('磁盘基线读取', before.includes(OLD_TEXT))

  // 注入 Proposal（不依赖真实模型）
  const inj = async (expectedHash) => api('/obsidian-workbench/dev/proposal-inject', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: sessionId, vault_id: VAULT_ID, path: NOTE_PATH, old_text: OLD_TEXT, new_text: NEW_TEXT, reason: '改写', expected_hash: expectedHash }),
  })
  const inj1 = await inj(contentHash)
  check('注入 Proposal #1（HTTP 200 pending）', inj1.status === 200 && inj1.body?.ok === true, JSON.stringify(inj1.body?.proposal?.proposalId ?? inj1.body))

  const proposalShown = await waitFor(`(() => {
    const p = document.querySelector('.obw-drawer-right .obw-proposal')
    return !!p
  })()`, 6000)
  check('UI 轮询显示 Proposal 卡片', !!proposalShown)
  const diffOk = await evalJs(`(() => {
    const p = document.querySelector('.obw-drawer-right .obw-proposal')
    if (!p) return false
    const del = p.querySelectorAll('.obw-diff-line.obw-diff-del').length > 0
    const add = p.querySelectorAll('.obw-diff-line.obw-diff-add').length > 0
    return del && add
  })()`)
  check('Diff 显示（删除行+新增行）', !!diffOk)
  evidence['01-diff'] = await screenshot('01-diff.png')

  // 拒绝：磁盘不变
  await clickByText('.obw-drawer-right .obw-proposal button', '拒绝')
  await sleep(800)
  const afterRejectGone = await evalJs("!document.querySelector('.obw-drawer-right .obw-proposal')")
  const diskAfterReject = readNote() === before
  check('拒绝后 UI 卡片消失', !!afterRejectGone)
  check('拒绝后磁盘不变', diskAfterReject)
  evidence['02-after-reject'] = await screenshot('02-after-reject.png')

  // 再注入 → 接受：同一 Markdown 文件变化
  const inj2 = await inj(contentHash)
  check('注入 Proposal #2', inj2.status === 200 && inj2.body?.ok === true)
  await waitFor("!!document.querySelector('.obw-drawer-right .obw-proposal')", 6000)
  await clickByText('.obw-drawer-right .obw-proposal button', '接受')
  const diskChanged = await waitFor(`true`, 10000) && await (async () => {
    for (let i = 0; i < 20; i += 1) {
      if (readNote().includes(NEW_TEXT)) return true
      await sleep(500)
    }
    return false
  })()
  check('接受后同一 Markdown 文件变化（含新文本）', diskChanged)
  evidence['03-after-accept'] = await screenshot('03-after-accept.png')

  // 撤销 AI：恢复
  const undoEnabled = await waitFor(`(() => {
    const b = [...document.querySelectorAll('.obw-drawer-right button')].find((e) => /^撤销 AI/.test((e.textContent || '').trim()) && !e.disabled)
    return !!b
  })()`, 8000)
  check('撤销按钮可用（undoState 轮询）', !!undoEnabled)
  await clickByText('.obw-drawer-right button', '撤销 AI')
  let restored = false
  for (let i = 0; i < 20; i += 1) {
    if (readNote() === before) { restored = true; break }
    await sleep(500)
  }
  check('撤销后磁盘恢复修改前内容', restored)
  evidence['04-after-undo'] = await screenshot('04-after-undo.png')

  // expectedHash 不匹配：接受被拒，磁盘不变
  const inj3 = await inj('deadbeef-deadbeef-deadbeef')
  check('注入 Proposal #3（错误 expectedHash）', inj3.status === 200 && inj3.body?.ok === true)
  await waitFor("!!document.querySelector('.obw-drawer-right .obw-proposal')", 6000)
  await clickByText('.obw-drawer-right .obw-proposal button', '接受')
  await sleep(800)
  const conflictToast = await evalJs(`(() => {
    const els = [...document.querySelectorAll('body *')]
    return els.some((e) => /应用冲突/.test(e.textContent || '') && (e.textContent || '').length < 200)
  })()`)
  const diskAfterConflict = readNote() === before
  check('expectedHash 不匹配 → 接受被拒（冲突提示）', !!conflictToast)
  check('冲突时磁盘不变', diskAfterConflict)
  if (!conflictToast) {
    const debugExpr = "(() => { const out = { fixed: [], conflictTexts: [], proposals: [] }; document.querySelectorAll('body *').forEach((e) => { const s = getComputedStyle(e); if (s.position === 'fixed' && (e.textContent || '').trim()) out.fixed.push((e.textContent || '').trim().slice(0, 120)); if (/冲突/.test(e.textContent || '') && (e.textContent || '').length < 400) out.conflictTexts.push((e.textContent || '').trim().slice(0, 200)); }); document.querySelectorAll('.obw-proposal').forEach((p) => out.proposals.push(p.textContent.slice(0, 80))); return out })()"
    console.log('DEBUG conflict step DOM:', JSON.stringify(await evalJs(debugExpr)).slice(0, 1500))
  }
  evidence['05-conflict'] = await screenshot('05-conflict.png')

  // 清理：拒绝残留 Proposal
  await clickByText('.obw-drawer-right .obw-proposal button', '拒绝')

  const failed = results.filter((r) => !r.ok)
  writeFileSync(join(EVIDENCE_DIR, 'verify-proposal.json'), JSON.stringify({ at: new Date().toISOString(), sessionId, results, evidence }, null, 2))
  console.log('SUMMARY: ' + (results.length - failed.length) + '/' + results.length + ' passed')
  console.log('EVIDENCE: ' + EVIDENCE_DIR + '/verify-proposal.json')
  process.exitCode = failed.length ? 1 : 0
}

const cmd = process.argv[2] ?? 'probe'
await connect()
try {
  if (cmd === 'probe') await probe()
  else if (cmd === 'inspect') await inspect()
  else if (cmd === 'verify-proposal') await verifyProposal()
  else throw new Error('unknown command: ' + cmd)
} finally {
  try { ws.close() } catch { /* ignore */ }
}
