#!/usr/bin/env node
/**
 * dev-gate3-model.mjs — Gate 3 最小隔离 Profile 模型链 A/B 诊断（dev-only）。
 * 用法：node scripts/dev-gate3-model.mjs <url> <label>
 * 行为：跳 API Key 引导 → 新建会话 → 显式选择 provider/model（opencode-go/deepseek-v4-pro）
 *       → 发“1+1=？”→ 轮询真实 assistant 消息 → 证据 JSON + 截图。
 * 依赖：headless Chrome CDP on 9222（受管 Job）。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const url = process.argv[2] || 'http://127.0.0.1:3280/'
const label = process.argv[3] || 'gate3'
const PROVIDER = process.env.OBW_PROVIDER || 'opencode-go'
const MODEL = process.env.OBW_MODEL || 'DeepSeek V4 Pro'
const ANSWER_WAIT_MS = Number(process.env.OBW_ANSWER_WAIT || 75000)
const EVIDENCE_DIR = 'recovery/gate3-evidence'

let ws
let msgId = 0
const pending = new Map()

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
    }, 20000)
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function connect() {
  const targets = await fetch('http://127.0.0.1:9222/json/list').then((r) => r.json())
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
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const p = join(EVIDENCE_DIR, name)
  writeFileSync(p, Buffer.from(data, 'base64'))
  return p
}

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
}

async function waitFor(expr, timeoutMs, interval = 600) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await evalJs(expr)
    if (v) return v
    await sleep(interval)
  }
  return null
}

/** 真实鼠标事件点击（React 合成事件兼容）。 */
const realClick = (selExpr) => evalJs(`(() => {
  const el = ${selExpr}
  if (!el) return false
  const r = el.getBoundingClientRect()
  for (const t of ['mousedown', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 }))
  }
  return true
})()`)

async function run() {
  await connect()
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const evidence = {}

  await send('Page.navigate', { url })
  await sleep(3500)

  // 跳过 API Key 引导（如出现）
  if (await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")) {
    await evalJs(`(() => { const el = [...document.querySelectorAll('button')].find((e) => (e.textContent || '').trim() === '稍后配置'); if (el) { el.click(); return true } return false })()`)
    await sleep(1500)
  }
  check('页面就绪（无 API Key 引导阻塞）', !(await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")))

  // 新建会话（fresh session 才有 composer 模型选择器）
  await realClick(`document.querySelector('.hHd-Xa_newSession')`)
  await sleep(2500)
  const sessionId = JSON.parse((await evalJs("localStorage.getItem('dsh.sessions.current')") || '{}')).sessionId || ''
  check('会话已创建（sessions.current 存在）', !!sessionId, sessionId)

  // 打开模型菜单 → 模型 cell → 选择 provider 组内的目标模型（显式，不用隐式默认）
  const triggerShown = await waitFor("!!document.querySelector('._7KE1Ra_trigger')", 8000)
  check('模型选择器出现在 composer', !!triggerShown)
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
    check('显式选中 provider=' + PROVIDER + ' model=' + MODEL, !!picked, 'trigger label=' + labelNow)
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
  check('输入框写入 1+1=？', !!typed)
  await sleep(600)
  const sendState = await evalJs(`(() => {
    const b = document.querySelector('button.uV2eYG_primary')
    return b ? { present: true, disabled: b.disabled } : { present: false }
  })()`)
  check('发送按钮可用', !!sendState && sendState.present && !sendState.disabled, JSON.stringify(sendState))
  if (sendState && sendState.present && !sendState.disabled) {
    await realClick(`document.querySelector('button.uV2eYG_primary')`)
    check('点击发送', true)
  } else {
    check('点击发送', false, '按钮不可用，未点击')
  }

  // 等真实 assistant 消息（1+1=2）
  const answer = await waitFor(`(() => {
    const els = [...document.querySelectorAll('body *')]
    return els.some((e) => e.children.length === 0 && /^\\s*2\\s*[.。!！]?\\s*$/.test((e.textContent || '').trim())) || els.some((e) => /1\\s*[+＋]\\s*1\\s*[=＝]\\s*2/.test(e.textContent || ''))
  })()`, ANSWER_WAIT_MS, 1000)
  check('真实 assistant 消息出现（1+1=2）', !!answer)
  if (!answer) {
    const tail = (await evalJs('document.body.innerText') || '').slice(-900).replace(/\n+/g, ' | ')
    console.log('NO ANSWER. body tail: ' + tail)
    evidence.noAnswerTail = tail
  }
  evidence.screenshot = await screenshot(label + '.png')
  evidence.sessionId = sessionId

  const failed = results.filter((r) => !r.ok)
  const summary = { at: new Date().toISOString(), label, url, provider: PROVIDER, model: MODEL, results, evidence }
  writeFileSync(join(EVIDENCE_DIR, label + '.json'), JSON.stringify(summary, null, 2))
  console.log('SUMMARY ' + label + ': ' + (results.length - failed.length) + '/' + results.length + ' passed')
  console.log('EVIDENCE: ' + EVIDENCE_DIR + '/' + label + '.json')
  try { ws.close() } catch { /* ignore */ }
  return failed.length === 0
}

const ok = await run()
process.exitCode = ok ? 0 : 1
