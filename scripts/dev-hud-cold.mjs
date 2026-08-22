#!/usr/bin/env node
/**
 * Cold-session HUD end-to-end gate (isolated profile only).
 *
 * Preconditions:
 * - DSH_HOME=~/.dsh-obsidian-dev obsidian-dev is serving the current candidate
 *   on 127.0.0.1:3180;
 * - a CDP Chrome target for that URL exists on 127.0.0.1:9222;
 * - the isolated state authorizes only repository fixture Vaults.
 *
 * The script creates a new session, opens the Sentinel fixture note, submits
 * the first user turn from the HUD, observes streamed/final HUD output, checks
 * session.history, and proves the fixture was not modified.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const CDP = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const PROVIDER = process.env.OBW_PROVIDER || 'opencode-go'
const MODEL = process.env.OBW_MODEL || 'MiMo V2.5'
const WAIT_MS = Number(process.env.OBW_ANSWER_WAIT || 120_000)
const NOTE_PATH = 'Sentinel测试笔记.md'
const SENTINEL = 'OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291'
const NOTE_FILE = join(ROOT, 'fixtures', 'vault-editor', NOTE_PATH)
const EVIDENCE = process.env.OBW_HUD_COLD_EVIDENCE_DIR || join(ROOT, 'recovery', 'alpha6', 'hud-cold')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const hashFile = () => createHash('sha256').update(readFileSync(NOTE_FILE)).digest('hex')

let ws
let callId = 0
const pending = new Map()
const consoleMessages = []

function send(method, params = {}) {
  const id = ++callId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    const timeout = setTimeout(() => {
      if (!pending.has(id)) return
      pending.delete(id)
      reject(new Error('CDP timeout: ' + method))
    }, 30_000)
    timeout.unref?.()
  })
}

async function connect() {
  const targets = await fetch(CDP + '/json/list').then((response) => response.json())
  const page = targets.find((item) => item.type === 'page' && item.url.startsWith(URL.replace(/\/$/, '')))
  if (!page) throw new Error('No isolated 3180 browser target. Open ' + URL + ' in the CDP browser first.')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const current = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) current.reject(new Error(message.error.message))
      else current.resolve(message.result)
      return
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      consoleMessages.push('[' + message.params.type + '] ' + (message.params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' '))
    }
    if (message.method === 'Runtime.exceptionThrown') {
      consoleMessages.push('[exception] ' + (message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? ''))
    }
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result?.value
}

async function waitFor(expression, timeout = 20_000, interval = 400) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(expression)
      if (value) return value
    } catch { /* tolerate navigation/transient React commits */ }
    await sleep(interval)
  }
  return null
}

const realClick = (elementExpression) => evaluate(`(() => {
  const element = ${elementExpression}
  if (!element) return false
  const rect = element.getBoundingClientRect()
  for (const type of ['mousedown', 'mouseup', 'click']) {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, button: 0 }))
  }
  return true
})()`)

function historyExpression(sessionId) {
  return `(async () => {
    const response = await fetch('/api/session.history', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'hud-cold-' + Date.now() + '-' + Math.random(), method: 'session.history', payload: { sessionId: ${JSON.stringify(sessionId)} } })
    })
    const json = await response.json()
    const events = json.result?.value?.events || []
    const text = (data) => {
      const blocks = Array.isArray(data?.message?.content) ? data.message.content : (Array.isArray(data?.content) ? data.content : [])
      return blocks.map((block) => block.text || '').join('')
    }
    return {
      count: events.length,
      types: events.map((entry) => entry.event?.type).filter(Boolean),
      users: events.filter((entry) => entry.event?.type === 'user/message').map((entry) => ({ seq: entry.event.seq, text: text(entry.event.data).slice(0, 800) })),
      assistants: events.filter((entry) => entry.event?.type === 'assistant/message').map((entry) => ({ seq: entry.event.seq, text: text(entry.event.data).slice(0, 1800) })),
      headers: events.filter((entry) => entry.event?.type === 'request/header').map((entry) => JSON.stringify(entry.event.data).slice(0, 16000)),
    }
  })()`
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true })
  const checks = []
  const check = (name, ok, detail = '') => {
    checks.push({ name, ok: !!ok, detail })
    console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
  }
  const evidence = { at: new Date().toISOString(), url: URL, provider: PROVIDER, model: MODEL, notePath: NOTE_PATH, checks }
  const beforeHash = hashFile()
  evidence.beforeHash = beforeHash

  const health = await fetch(URL + 'obsidian-workbench/health').then((response) => response.json())
  const state = await fetch(URL + 'obsidian-workbench/state').then((response) => response.json())
  check('candidate health is v1.2.0-alpha.7', health.ok && health.version === '1.2.0-alpha.7', JSON.stringify(health))
  const fixtureOnly = Array.isArray(state.vaults) && state.vaults.length > 0
    && state.vaults.every((vault) => String(vault.path).startsWith(join(ROOT, 'fixtures') + '/'))
    && state.vaults.some((vault) => vault.active && vault.name === 'vault-editor')
  check('isolated state contains fixture Vaults only', fixtureOnly, (state.vaults || []).map((vault) => vault.name + ':' + vault.path).join(' | '))
  if (!fixtureOnly) throw new Error('Safety gate: 3180 is not the isolated fixture profile.')

  await connect()
  await send('Page.navigate', { url: URL })
  await waitFor('!!window.__DSH_BOOT__ && !!document.querySelector(".obw-hud-launcher")', 25_000)
  if (await evaluate("document.body.innerText.includes('添加一个 API Key 开始使用')")) {
    await realClick(`[...document.querySelectorAll('button')].find((button) => (button.textContent || '').trim() === '稍后配置')`)
    await sleep(800)
  }
  check('HUD client mounted', await evaluate('!!document.querySelector(".obw-hud-launcher")'))

  const created = await realClick(`document.querySelector('.hHd-Xa_newSession')`)
  await sleep(1_500)
  const sessionId = JSON.parse((await evaluate("localStorage.getItem('dsh.sessions.current')") || '{}')).sessionId || ''
  evidence.sessionId = sessionId
  check('new cold session created', created && !!sessionId, sessionId)

  // A blank DSH session may intentionally retain an unsent draft across a
  // reload.  Clear that draft through the visible input's normal event path;
  // otherwise the HUD correctly waits rather than overwriting user text.
  const clearedDraft = await evaluate(`(() => {
    const textarea = document.querySelector('textarea.uV2eYG_input')
      || [...document.querySelectorAll('textarea')].find((item) => !item.closest('.obw-hud, .obw-drawer'))
    if (!textarea) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, '')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    return textarea.value === ''
  })()`)
  check('cold-session composer starts with an empty visible draft', clearedDraft)
  const historyBefore = sessionId ? await evaluate(historyExpression(sessionId)) : null
  evidence.historyBefore = historyBefore
  check('cold session has no prior user or assistant message', (historyBefore?.users?.length || 0) === 0 && (historyBefore?.assistants?.length || 0) === 0,
    `users=${historyBefore?.users?.length || 0} assistants=${historyBefore?.assistants?.length || 0}`)

  const trigger = await waitFor("!!document.querySelector('._7KE1Ra_trigger')", 8_000)
  let picked = false
  if (trigger) {
    await realClick(`document.querySelector('._7KE1Ra_trigger')`)
    await sleep(500)
    await realClick(`[...document.querySelectorAll('button[role=menuitem]')].find((button) => (button.textContent || '').includes('模型'))`)
    await sleep(700)
    picked = await evaluate(`(() => {
      const group = [...document.querySelectorAll('section[role=group]')].find((section) => (section.getAttribute('aria-labelledby') || '').includes(${JSON.stringify(PROVIDER)}))
      const option = group && [...group.querySelectorAll('button[role=menuitemradio]')].find((button) => (button.getAttribute('title') || '').trim() === ${JSON.stringify(MODEL)})
      if (!option) return false
      option.click()
      return true
    })()`)
    await sleep(600)
  }
  check('model explicitly selected', picked, PROVIDER + '/' + MODEL)

  if (!(await evaluate('!!document.querySelector(".obw-drawer-left")'))) {
    await realClick(`document.querySelector('.obw-toggle-left') || document.querySelector('button[title^="打开 Obsidian 笔记导航"]')`)
    await sleep(500)
  }
  const opened = await evaluate(`(() => {
    const note = [...document.querySelectorAll('.obw-drawer-left .obw-nav-file, .obw-drawer-left .obw-row.obw-file')]
      .find((element) => (element.getAttribute('title') || element.textContent || '').includes(${JSON.stringify(NOTE_PATH)}))
    if (!note) return false
    note.click()
    return true
  })()`)
  check('Sentinel fixture note opened', opened)
  const noteReady = await waitFor(`document.querySelector('.obw-docbar-title')?.textContent?.includes(${JSON.stringify('Sentinel')})`, 10_000)
  check('document workspace shows fixture note', noteReady)

  await realClick(`document.querySelector('.obw-hud-launcher')`)
  await waitFor('!!document.querySelector(".obw-hud[data-obw-hud=idle]")', 5_000)
  // HUD v2 intentionally persists its last mode.  A cold gate must be
  // independent of that user preference, so switch through the visible tab
  // before filling the ask composer (never mutate localStorage directly).
  const askMode = await realClick(`[...document.querySelectorAll('.obw-hud [role=tab]')].find((button) => (button.textContent || '').trim() === '问 AI')`)
  const askReady = await waitFor(`document.querySelector('.obw-hud')?.dataset.mode === 'ask'`, 5_000)
  check('HUD cold gate explicitly enters ask mode', askMode && askReady)
  await evaluate(`(() => {
    const select = document.querySelector('.obw-hud-scope-select')
    select.value = 'workbench'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    window.__obwHudAsk = null
    if (!window.__obwHudFetch) {
      window.__obwHudFetch = window.fetch.bind(window)
      window.fetch = async (...args) => {
        const response = await window.__obwHudFetch(...args)
        const target = String(args[0] || '')
        if (target.includes('/obsidian-workbench/bridge/local-ask')) {
          response.clone().json().then((json) => { window.__obwHudAsk = json }).catch(() => {})
        }
        return response
      }
    }
    const textarea = document.querySelector('.obw-hud-composer textarea')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, '请只回答当前笔记中的唯一标记字符串，不要猜测，也不要调用写入工具。')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  const contextLabel = await evaluate("document.querySelector('.obw-hud-context-label')?.textContent || ''")
  check('HUD automatically bound current workbench note', contextLabel.includes('Sentinel'), contextLabel)

  const clientReady = await waitFor(`fetch('/obsidian-workbench/bridge/status').then((response) => response.json()).then((value) => value.clientFresh === true && value.client?.draftBusy === false)`, 10_000)
  check('cold session HUD consumer heartbeat is ready', clientReady)
  const sent = await realClick(`document.querySelector('.obw-hud-send:not(:disabled)')`)
  check('first user question queued from HUD', sent)

  const captured = await waitFor('window.__obwHudAsk?.request?.id || null', 8_000)
  const requestId = captured ? await evaluate('window.__obwHudAsk.request.id') : ''
  evidence.requestId = requestId
  check('HUD broker returned request id', !!requestId, requestId)

  const terminalRequest = requestId && await waitFor(`fetch('/obsidian-workbench/bridge/local-result?id=' + encodeURIComponent(${JSON.stringify(requestId)})).then((response) => response.json()).then((value) => ['complete', 'error', 'cancelled'].includes(value.request?.status) ? value.request : null)`, WAIT_MS, 1_000)
  const latestRequest = requestId
    ? await evaluate(`fetch('/obsidian-workbench/bridge/local-result?id=' + encodeURIComponent(${JSON.stringify(requestId)})).then((response) => response.json()).then((value) => value.request || null)`)
    : null
  const complete = terminalRequest?.status === 'complete' ? terminalRequest : null
  evidence.request = latestRequest
  check('HUD received a completed real model turn', !!complete, latestRequest ? `status=${latestRequest.status} chars=${latestRequest.responseText.length}` : 'timeout')
  check('HUD answer contains exact fixture sentinel', !!complete?.responseText?.includes(SENTINEL), (complete?.responseText || '').slice(0, 240))
  check('request retained current-note provenance', latestRequest?.context?.vaultName === 'vault-editor' && latestRequest?.context?.path === NOTE_PATH,
    latestRequest?.context ? latestRequest.context.vaultName + '/' + latestRequest.context.path : '')

  const history = sessionId ? await evaluate(historyExpression(sessionId)) : null
  evidence.history = history
  const headers = history?.headers || []
  const assistants = history?.assistants || []
  check('session.history request header contains Obsidian context and sentinel', headers.some((header) => header.includes('obsidian_context') && header.includes(SENTINEL)), 'headers=' + headers.length)
  check('session.history contains real assistant sentinel answer', assistants.some((message) => message.text.includes(SENTINEL)), 'assistantMessages=' + assistants.length)

  const screenshot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(EVIDENCE, 'hud-cold-complete.png'), Buffer.from(screenshot.data, 'base64'))
  const afterHash = hashFile()
  evidence.afterHash = afterHash
  check('fixture note hash unchanged', afterHash === beforeHash, beforeHash)
  const badConsole = consoleMessages.filter((line) => /loaded without registering|Failed to load plugins|Uncaught|TypeError|ReferenceError/i.test(line))
  evidence.consoleErrors = badConsole
  check('no plugin-load or uncaught browser errors', badConsole.length === 0, badConsole.slice(0, 3).join(' | '))

  writeFileSync(join(EVIDENCE, 'result.json'), JSON.stringify(evidence, null, 2))
  ws.close()
  if (checks.some((item) => !item.ok)) process.exitCode = 1
}

main().catch((error) => {
  console.error('HUD cold gate failed:', error instanceof Error ? error.stack : String(error))
  try { ws?.close() } catch { /* ignore */ }
  process.exitCode = 1
})
