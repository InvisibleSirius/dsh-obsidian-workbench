#!/usr/bin/env node
/**
 * Native Obsidian companion evidence gate.
 *
 * This script deliberately targets the checked-in synthetic vault only. It
 * records/verifies filesystem and bridge evidence around the visual Obsidian
 * steps performed with Computer Use; it never automates or opens a real Vault.
 *
 * Usage:
 *   node scripts/native-obsidian-e2e.mjs preflight
 *   node scripts/native-obsidian-e2e.mjs installed
 *   node scripts/native-obsidian-e2e.mjs reject
 *   node scripts/native-obsidian-e2e.mjs accept
 *   node scripts/native-obsidian-e2e.mjs final
 *   node scripts/native-obsidian-e2e.mjs restore
 */
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const VAULT = join(ROOT, 'fixtures', 'vault-editor')
const OBSIDIAN_DIR = join(VAULT, '.obsidian')
const PLUGIN_ID = 'dsh-obsidian-hud'
const PLUGIN_SOURCE = join(ROOT, 'obsidian-companion')
const PLUGIN_TARGET = join(OBSIDIAN_DIR, 'plugins', PLUGIN_ID)
const NOTE_REL = 'Native HUD E2E.md'
const NOTE = join(VAULT, NOTE_REL)
const CAPTURE_REL = 'Inbox/Native-HUD-E2E-Capture.md'
const CAPTURE = join(VAULT, CAPTURE_REL)
const SERVER_URL = 'http://127.0.0.1:3180'
const TOKEN_PATH = join(homedir(), '.dsh-obsidian-dev', 'storages', 'obsidian-workbench', 'bridge-token')
const EVIDENCE_DIR = join(ROOT, 'recovery', 'alpha6', 'native-obsidian')
const BASELINE_NOTE = join(EVIDENCE_DIR, 'Native HUD E2E.baseline.md')
const BASELINE_META = join(EVIDENCE_DIR, 'baseline.json')
const ACTION = process.argv[2] || 'preflight'
const ACTIONS = new Set(['preflight', 'installed', 'reject', 'accept', 'final', 'restore'])
const EXPECTED_VERSION = '1.2.0-alpha.6'
const EXPECTED_SENTINEL = 'OBSIDIAN_NATIVE_HUD_SENTINEL_520641'
const REJECT_GUARD = 'NATIVE_REJECT_GUARD_271904 must remain byte-for-byte unchanged.'
const ACCEPT_TARGET = 'NATIVE_ACCEPT_TARGET_683152'
const ACCEPTED_MARKER = 'NATIVE_HUD_ACCEPTED_905317'

if (!ACTIONS.has(ACTION)) {
  console.error(`Unknown action: ${ACTION}`)
  process.exit(2)
}

const checks = []
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok, ...(detail ? { detail: String(detail) } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const backups = () => readdirSync(VAULT)
  .filter((name) => name.startsWith(`${NOTE_REL}.dshbak-`))
  .sort()

async function fetchJson(path, options) {
  const response = await fetch(`${SERVER_URL}${path}`, options)
  const body = await response.json().catch(() => null)
  return { response, body }
}

function ensureSyntheticBoundary() {
  check('test Vault is the exact project fixture', resolve(VAULT) === join(ROOT, 'fixtures', 'vault-editor'), relative(ROOT, VAULT))
  check('Obsidian marker directory exists', existsSync(OBSIDIAN_DIR), relative(ROOT, OBSIDIAN_DIR))
  check('synthetic native test note exists', existsSync(NOTE), NOTE_REL)
  if (!existsSync(NOTE)) return ''
  const note = readFileSync(NOTE, 'utf8')
  check('note contains the synthetic context sentinel', note.includes(EXPECTED_SENTINEL))
  check('note contains the reject guard', note.includes(REJECT_GUARD))
  check('note remains under the fixture root', resolve(NOTE).startsWith(resolve(VAULT) + '/'))
  return note
}

async function bridgePreflight() {
  const health = await fetchJson('/obsidian-workbench/health')
  check('isolated HUD health is reachable', health.response.status === 200 && health.body?.ok === true, `status=${health.response.status}`)
  check('isolated HUD version is the candidate', health.body?.version === EXPECTED_VERSION, `version=${health.body?.version || 'missing'}`)

  const stateResult = await fetchJson('/obsidian-workbench/state')
  const state = stateResult.body
  const active = state?.vaults?.find((vault) => vault.active)
  check('isolated state is readable', stateResult.response.status === 200 && state?.ok === true)
  check('active Vault is vault-editor', active?.name === 'vault-editor', active?.name || 'missing')
  check('active Vault path is the exact synthetic fixture', resolve(active?.path || '/') === resolve(VAULT), active?.path || 'missing')
  check('all isolated Vaults stay below project fixtures', Array.isArray(state?.vaults) && state.vaults.every((vault) => resolve(vault.path).startsWith(join(ROOT, 'fixtures') + '/')))

  check('pairing token exists', existsSync(TOKEN_PATH), TOKEN_PATH)
  let token = ''
  if (existsSync(TOKEN_PATH)) {
    const tokenStat = statSync(TOKEN_PATH)
    check('pairing token mode is 0600', (tokenStat.mode & 0o777) === 0o600, (tokenStat.mode & 0o777).toString(8))
    token = readFileSync(TOKEN_PATH, 'utf8').trim()
    check('pairing token has production-strength length', token.length >= 32, `chars=${token.length}`)
  }
  if (token) {
    const auth = await fetchJson('/obsidian-workbench/bridge/external-context', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'native-e2e-preflight',
        source: 'obsidian',
        vaultName: 'vault-editor',
        path: NOTE_REL,
        title: 'Native HUD E2E',
        selectionText: '',
        startLine: 1,
        endLine: 1,
      }),
    })
    check('authenticated external bridge accepts the synthetic context', auth.response.status === 200 && auth.body?.ok === true, `status=${auth.response.status}`)
  }
  return { health: health.body, state }
}

function pluginHashes(root) {
  const result = {}
  for (const name of ['manifest.json', 'main.js', 'styles.css']) {
    const file = join(root, name)
    if (existsSync(file)) result[name] = sha256(file)
  }
  return result
}

function verifyInstalled() {
  const sourceHashes = pluginHashes(PLUGIN_SOURCE)
  const targetHashes = pluginHashes(PLUGIN_TARGET)
  check('companion target directory exists', existsSync(PLUGIN_TARGET), relative(ROOT, PLUGIN_TARGET))
  check('installed companion is byte-identical to source', JSON.stringify(targetHashes) === JSON.stringify(sourceHashes), JSON.stringify(targetHashes))
  if (existsSync(join(PLUGIN_TARGET, 'manifest.json'))) {
    const manifest = json(join(PLUGIN_TARGET, 'manifest.json'))
    check('installed companion identity matches', manifest.id === PLUGIN_ID, manifest.id)
    check('installed companion version matches candidate', manifest.version === EXPECTED_VERSION, manifest.version)
  }

  const enabledFile = join(OBSIDIAN_DIR, 'community-plugins.json')
  const enabled = existsSync(enabledFile) ? json(enabledFile) : []
  check('Obsidian has enabled the companion', Array.isArray(enabled) && enabled.includes(PLUGIN_ID), JSON.stringify(enabled))

  const dataFile = join(PLUGIN_TARGET, 'data.json')
  check('companion settings data exists', existsSync(dataFile), relative(ROOT, dataFile))
  if (existsSync(dataFile)) {
    const data = json(dataFile)
    check('companion targets isolated 3180', String(data.serverUrl || '').replace(/\/+$/, '') === SERVER_URL, data.serverUrl)
    check('companion uses the isolated token path', resolve(String(data.tokenPath || '').replace(/^~(?=\/)/, homedir())) === TOKEN_PATH, data.tokenPath)
  }
  return { sourceHashes, targetHashes }
}

function readBaseline() {
  if (!existsSync(BASELINE_META) || !existsSync(BASELINE_NOTE)) throw new Error('Run preflight before native UI verification.')
  return json(BASELINE_META)
}

function verifyRejected(meta) {
  const currentHash = sha256(NOTE)
  check('reject kept the test note byte-identical', currentHash === meta.noteSha256, currentHash)
  check('reject guard is still present', readFileSync(NOTE, 'utf8').includes(REJECT_GUARD))
}

function verifyAccepted(meta) {
  const content = readFileSync(NOTE, 'utf8')
  const currentHash = sha256(NOTE)
  check('accept changed the test note hash', currentHash !== meta.noteSha256, currentHash)
  check('accepted marker is present after explicit confirmation', content.includes(ACCEPTED_MARKER))
  check('original accept target was replaced', !content.includes(ACCEPT_TARGET))
  const createdBackups = backups().filter((name) => !meta.backupsBefore.includes(name))
  check('accepted edit created a rollback backup', createdBackups.length >= 1, JSON.stringify(createdBackups))
  return { currentHash, createdBackups }
}

function verifyCaptureAbsent() {
  check('rejected quick-capture target is absent', !existsSync(CAPTURE), CAPTURE_REL)
}

function writeEvidence(name, payload) {
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const file = join(EVIDENCE_DIR, `${name}.json`)
  writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), action: ACTION, ...payload, checks }, null, 2)}\n`, 'utf8')
  console.log(`Evidence: ${relative(ROOT, file)}`)
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const note = ensureSyntheticBoundary()

  if (ACTION === 'restore') {
    const meta = readBaseline()
    copyFileSync(BASELINE_NOTE, NOTE)
    chmodSync(NOTE, 0o600)
    if (existsSync(CAPTURE)) unlinkSync(CAPTURE)
    const captureDir = dirname(CAPTURE)
    if (existsSync(captureDir) && readdirSync(captureDir).length === 0) rmdirSync(captureDir)
    const removedBackups = []
    for (const name of backups()) {
      if (!meta.backupsBefore.includes(name)) {
        unlinkSync(join(VAULT, name))
        removedBackups.push(name)
      }
    }
    check('baseline note restored exactly', sha256(NOTE) === meta.noteSha256, sha256(NOTE))
    verifyCaptureAbsent()
    writeEvidence('restore', { noteSha256: sha256(NOTE), removedBackups })
  } else {
    const runtime = await bridgePreflight()
    verifyCaptureAbsent()
    if (ACTION === 'preflight') {
      check('test note has not already been accepted', note.includes(ACCEPT_TARGET) && !note.includes(ACCEPTED_MARKER))
      const meta = {
        vault: VAULT,
        note: NOTE_REL,
        noteSha256: sha256(NOTE),
        capture: CAPTURE_REL,
        captureAbsent: !existsSync(CAPTURE),
        backupsBefore: backups(),
        sourcePluginHashes: pluginHashes(PLUGIN_SOURCE),
        candidateVersion: EXPECTED_VERSION,
        isolatedServer: SERVER_URL,
        tokenPath: TOKEN_PATH,
      }
      copyFileSync(NOTE, BASELINE_NOTE)
      writeFileSync(BASELINE_META, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
      writeEvidence('preflight', { ...meta, health: runtime.health, activeVault: runtime.state?.vaults?.find((vault) => vault.active) || null })
    } else {
      const meta = readBaseline()
      const installed = verifyInstalled()
      const extra = {}
      if (ACTION === 'reject') verifyRejected(meta)
      if (ACTION === 'accept') Object.assign(extra, verifyAccepted(meta))
      if (ACTION === 'final') {
        verifyRejected(meta)
        const status = await fetchJson('/obsidian-workbench/bridge/status')
        check('native companion context reached the bridge', status.response.status === 200 && status.body?.context?.deviceId === 'obsidian-desktop', status.body?.context?.deviceId || 'missing')
        check('native companion context belongs to the synthetic note', status.body?.context?.vaultName === 'vault-editor' && status.body?.context?.path === NOTE_REL, `${status.body?.context?.vaultName || '?'}/${status.body?.context?.path || '?'}`)
      }
      writeEvidence(ACTION, { noteSha256: sha256(NOTE), ...installed, ...extra, health: runtime.health })
    }
  }

  const failed = checks.filter((item) => !item.ok)
  if (failed.length) {
    console.error(`FAILED: ${failed.length}/${checks.length}`)
    process.exitCode = 1
  } else {
    console.log(`PASS: ${checks.length}/${checks.length}`)
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error))
  process.exitCode = 1
})
