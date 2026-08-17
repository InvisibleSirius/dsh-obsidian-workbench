#!/usr/bin/env node
/**
 * dev-gate6.mjs — Gate 6 Release Candidate 验收（dev-only，隔离环境）。
 *
 * 覆盖（全部真实执行，结果写 recovery/gate6-evidence/gate6.json）：
 *  0. 质量门禁：typecheck / lint / build / 全部单元测试（79/79）
 *  1. 打包产物：npm pack 生成新鲜 tgz（含 CitationsTail matched 修复）
 *  2. 插件身份契约：本地（obsidian-dev profile）+ live（3180 boot entries）
 *  3. 3180 连续冷启动 ×3：每次健康检查 + boot entries + client.js + host health，结束后关闭
 *  4. 打包产物安装测试：克隆 profile rc-verify（gate3-min 结构）→ dsh plugin add tgz →
 *     3290 启动 → boot entries 含插件 + client.js 可达 + 无加载错误 → 关闭
 *  5. 打包产物卸载测试：dsh plugin remove → 3290 重启 → boot entries 不含插件 + 无加载错误 → 关闭
 *  6. 历史证据汇总：Gate 3A/B 对照、Gate 4（27/27）、Gate 5（22/22）证据文件存在性与结论
 *  7. 日志扫描：所有隔离服务日志无 "loaded without registering" / "Failed to load plugins"
 *
 * 边界：绝不触碰 3080；不连接真实 Vault；凭据不读取不输出；只关闭本脚本启动的子进程。
 * 用法：node scripts/dev-gate6.mjs
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { execSync } = require('node:child_process')

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE_DIR = join(ROOT, 'recovery', 'gate6-evidence')
const ISOLATED_HOME = join(homedir(), '.dsh-obsidian-dev')
const PORT = 3180
const RC_PORT = 3290
const PROFILE = 'obsidian-dev'
const RC_PROFILE = 'rc-verify'
const DEV_URL = `http://127.0.0.1:${PORT}/`
const RC_URL = `http://127.0.0.1:${RC_PORT}/`
const PACKAGE_NAME = '@dsh-external/dsh-obsidian-workbench'
const TARBALL = join(ROOT, 'dsh-external-dsh-obsidian-workbench-1.0.0-rc.0.tgz')
const started = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''))
}

async function httpGet(url, timeoutMs = 4000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    return { status: res.status, body: await res.text() }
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
  try {
    const out = execSync(`ps -axo pid=,command= | grep -E 'dsh|@deepseek-ai/dsh' | grep -v grep`, { encoding: 'utf8', maxBuffer: 1024 * 1024 })
      .split('\n').map((l) => l.trim()).filter(Boolean)
    const hit = out.find((l) => l.includes(String(port)))
    if (!hit) return { running: false }
    return { running: true, cmdline: hit.trim() }
  } catch {
    return { running: 'unknown' }
  }
}

/** 启动一个隔离 dsh 服务；返回 { proc, logPath }。 */
async function startServer(profile, port, label, logName) {
  const owner = await checkPortOwner(port)
  if (owner.running === true) throw new Error(`端口 ${port} 已有进程，拒绝启动：${owner.cmdline.slice(0, 160)}`)
  if (owner.running === 'unknown') {
    const r = await httpGet(`http://127.0.0.1:${port}/`)
    if (r.status !== 0) throw new Error(`端口 ${port} 有响应但 ps 被拒，身份不明，拒绝触碰`)
  }
  const logPath = join(EVIDENCE_DIR, logName)
  const fd = require('node:fs').openSync(logPath, 'a')
  const proc = spawn('dsh', ['--profile', profile, '--host', '127.0.0.1', '--port', String(port)], {
    env: { ...process.env, DSH_HOME: ISOLATED_HOME },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  proc.stdout.on('data', (d) => require('node:fs').appendFileSync(fd, sanitizeLine(d.toString())))
  proc.stderr.on('data', (d) => require('node:fs').appendFileSync(fd, sanitizeLine(d.toString())))
  proc.on('exit', () => { try { require('node:fs').closeSync(fd) } catch { /* ignore */ } })
  console.log(`[gate6] 启动 ${label}（profile=${profile} port=${port}）pid=${proc.pid}`)
  return { proc, logPath }
}

async function waitHealthy(url, marker, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const r = await httpGet(url)
    if (r.status === 200 && (!marker || r.body.includes(marker))) return r.body
    await sleep(800)
  }
  return null
}

async function stopProc(proc, label) {
  if (proc.exitCode !== null) return
  console.log(`[gate6] 关闭 ${label}（pid ${proc.pid}）`)
  proc.kill('SIGTERM')
  await sleep(1200)
  if (proc.exitCode === null) { try { proc.kill('SIGKILL') } catch { /* ignore */ } }
  await sleep(500)
}

/** 一次冷启动验证：启动→健康→boot entries→client.js→host health→关闭；返回 { ok, boot, clientOk, healthOk, errors }。 */
async function coldStart(profile, port, url, label, logName, expectPlugin) {
  const out = { ok: false, boot: false, clientOk: false, healthOk: false, errors: [] }
  const { proc, logPath } = await startServer(profile, port, label, logName)
  const body = await waitHealthy(url, '__DSH_BOOT__', 60000)
  out.boot = !!body && (expectPlugin ? body.includes(PACKAGE_NAME) : !body.includes(PACKAGE_NAME))
  if (expectPlugin && body) {
    const client = await httpGet(url + 'plugins/' + PACKAGE_NAME + '/client.js')
    out.clientOk = client.status === 200 && client.body.includes('__ModuleLoader__')
    const health = await httpGet(url + 'obsidian-workbench/health')
    out.healthOk = health.status === 200 && health.body.includes('"ok":true')
  }
  await sleep(500)
  await stopProc(proc, label)
  await sleep(1500)
  let log = ''
  try { log = readFileSync(logPath, 'utf8') } catch { /* ignore */ }
  out.errors = [
    ...(log.includes('loaded without registering') ? ['loaded without registering'] : []),
    ...(log.includes('Failed to load plugins') ? ['Failed to load plugins'] : []),
  ]
  out.ok = out.boot && (expectPlugin ? out.clientOk && out.healthOk : true) && out.errors.length === 0
  return out
}

async function runQualityGates() {
  console.log('\n[gate6] 0. 质量门禁')
  const run = (name, cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 300000 })
    return { code: r.status ?? -1, all: r.stdout + r.stderr }
  }
  const tc = run('typecheck', 'npx', ['tsc', '-p', 'tsconfig.json', '--noEmit'])
  check('typecheck exit 0', tc.code === 0, 'exit=' + tc.code)
  const lint = run('lint', 'node', ['scripts/lint.mjs'])
  check('lint 0 failed', lint.code === 0 && /0 failed/.test(lint.all), 'exit=' + lint.code)
  const build = run('build', 'bash', ['scripts/build.sh'])
  check('build 完成', build.code === 0 && /Build complete/.test(build.all), 'exit=' + build.code)
  const tests = run('test', 'node', ['--test', '--test-timeout=30000', ...['test/*.test.mjs'].flatMap((p) => execSync(`ls test/*.test.mjs`, { cwd: ROOT, encoding: 'utf8' }).trim().split('\n'))])
  const pass = (tests.all.match(/pass (\d+)/) || [])[1]
  const fail = (tests.all.match(/fail (\d+)/) || [])[1]
  const ok = tests.code === 0 && fail === '0' && Number(pass) >= 79
  check('单元测试全部通过（≥79，0 fail）', ok, `pass=${pass} fail=${fail}`)
  return { typecheck: tc, lint, build, tests }
}

async function runPack() {
  console.log('\n[gate6] 1. 打包产物')
  const r = spawnSync('npm', ['pack', '--pack-destination', ROOT], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  const ok = r.status === 0 && existsSync(TARBALL)
  const sha = ok ? execSync(`shasum -a 256 "${TARBALL}"`, { encoding: 'utf8' }).trim() : ''
  check('npm pack 生成 tgz', ok, sha.slice(0, 80))
  return { tgz: TARBALL, sha256: sha }
}

async function runIdentity() {
  console.log('\n[gate6] 2. 插件身份契约（隔离 obsidian-dev）')
  const liveUrl = DEV_URL
  const server = await startServer(PROFILE, PORT, 'obsidian-dev(3180)', 'gate6-identity.log')
  await waitHealthy(liveUrl, '__DSH_BOOT__')
  const local = spawnSync('node', ['scripts/verify-plugin-identity.mjs', '--profile', join(ISOLATED_HOME, 'profiles', PROFILE)], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, DSH_HOME: ISOLATED_HOME },
  })
  check('身份契约（本地 profile）', local.status === 0, 'exit=' + local.status)
  const live = spawnSync('node', ['scripts/verify-plugin-identity.mjs', '--profile', join(ISOLATED_HOME, 'profiles', PROFILE), '--live', liveUrl], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, DSH_HOME: ISOLATED_HOME },
  })
  check('身份契约（live boot entries）', live.status === 0, 'exit=' + live.status)
  await stopProc(server.proc, 'obsidian-dev(3180)')
  return { localTail: (local.stdout + local.stderr).slice(-600), liveTail: (live.stdout + live.stderr).slice(-600) }
}

async function runColdStarts() {
  console.log('\n[gate6] 3. 3180 连续冷启动 ×3')
  const runs = []
  for (let i = 1; i <= 3; i += 1) {
    const r = await coldStart(PROFILE, PORT, DEV_URL, `cold-start#${i}`, `gate6-cold-${i}.log`, true)
    runs.push(r)
    check(`冷启动 #${i}：健康 + boot entries + client.js + host health + 无加载错误`, r.ok,
      JSON.stringify({ boot: r.boot, clientOk: r.clientOk, healthOk: r.healthOk, errors: r.errors }))
    await sleep(2000)
  }
  return runs
}

async function runPackagedInstallUninstall() {
  console.log('\n[gate6] 4/5. 打包产物安装/卸载（克隆 profile rc-verify）')
  const rcDir = join(ISOLATED_HOME, 'profiles', RC_PROFILE)
  // 从 gate3-min 结构复制（无插件依赖）
  const srcDir = join(ISOLATED_HOME, 'profiles', 'gate3-min')
  if (!existsSync(srcDir)) throw new Error('gate3-min profile 不存在，无法克隆')
  rmSync(rcDir, { recursive: true, force: true })
  mkdirSync(rcDir, { recursive: true })
  for (const f of ['package.json', 'pnpm-workspace.yaml']) {
    if (existsSync(join(srcDir, f))) copyFileSync(join(srcDir, f), join(rcDir, f))
  }
  writeFileSync(join(rcDir, 'cordis.patch.yml'), '[]\n', 'utf8')
  console.log('[gate6] rc-verify profile 已从 gate3-min 克隆')

  const add = spawnSync('dsh', ['plugin', '--profile', RC_PROFILE, 'add', TARBALL], {
    encoding: 'utf8', timeout: 300000, env: { ...process.env, DSH_HOME: ISOLATED_HOME },
  })
  const pkg = existsSync(join(rcDir, 'package.json')) ? readFileSync(join(rcDir, 'package.json'), 'utf8') : ''
  const installed = add.status === 0 && (pkg.includes('@dsh-external/dsh-obsidian-workbench') || pkg.includes('dsh-obsidian-workbench'))
  check('dsh plugin add（tgz 安装到 rc-verify）', installed, 'exit=' + add.status)

  // 安装后启动验证（3290）
  const bootAfter = await coldStart(RC_PROFILE, RC_PORT, RC_URL, 'rc-verify(3290) install', 'gate6-rc-install.log', true)
  check('安装后启动：boot entries 含插件 + client.js 可达 + host health + 无加载错误', bootAfter.ok,
    JSON.stringify({ boot: bootAfter.boot, clientOk: bootAfter.clientOk, healthOk: bootAfter.healthOk, errors: bootAfter.errors }))
  await sleep(1500)

  const rm = spawnSync('dsh', ['plugin', '--profile', RC_PROFILE, 'remove', PACKAGE_NAME], {
    encoding: 'utf8', timeout: 120000, env: { ...process.env, DSH_HOME: ISOLATED_HOME },
  })
  const pkgAfter = readFileSync(join(rcDir, 'package.json'), 'utf8')
  const removed = rm.status === 0 && !pkgAfter.includes(PACKAGE_NAME) && !pkgAfter.includes('dsh-obsidian-workbench')
  check('dsh plugin remove（卸载）', removed, 'exit=' + rm.status)

  const bootAfterRm = await coldStart(RC_PROFILE, RC_PORT, RC_URL, 'rc-verify(3290) remove', 'gate6-rc-remove.log', false)
  check('卸载后启动：boot entries 不含插件 + 无加载错误', bootAfterRm.ok,
    JSON.stringify({ boot: bootAfterRm.boot, errors: bootAfterRm.errors }))
  await sleep(1500)
  return { add, rm }
}

async function runEvidenceSummary() {
  console.log('\n[gate6] 6. 历史证据汇总')
  const files = {
    gate3A: join(ROOT, 'recovery', 'gate3-evidence', 'a-min-no-plugin.json'),
    gate3B: join(ROOT, 'recovery', 'gate3-evidence', 'b-with-plugin.json'),
    gate3Compare: join(ROOT, 'recovery', 'gate3-evidence', 'ab-comparison.json'),
    gate4: join(ROOT, 'recovery', 'gate4-evidence', 'gate4.json'),
    gate5: join(ROOT, 'recovery', 'gate5-evidence', 'gate5.json'),
  }
  const read = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }
  const g3a = read(files.gate3A)
  const g3b = read(files.gate3B)
  const g3c = read(files.gate3Compare)
  const g4 = read(files.gate4)
  const g5 = read(files.gate5)
  check('Gate 3A 证据存在且全部 PASS（Kimi 8/8 记录由 run-gate3-ab 重跑为 13/13 超集）',
    !!g3a && g3a.results.length >= 8 && g3a.results.filter((r) => r.ok).length === g3a.results.length,
    g3a ? `${g3a.results.filter((r) => r.ok).length}/${g3a.results.length}` : '缺失')
  check('Gate 3B 证据存在且 16/16 PASS', !!g3b && g3b.results.filter((r) => r.ok).length === 16)
  check('Gate 3 A/B 对照结论：加载插件不影响模型链', !!g3c && /不影响模型链/.test(g3c.conclusion || ''))
  const g4Pass = g4 ? g4.results.filter((r) => r.ok).length : 0
  const g4Total = g4 ? g4.results.length : 0
  check('Gate 4 真实 AI Proposal 端到端 27/27', g4Pass === 27 && g4Total === 27, `${g4Pass}/${g4Total}`)
  const g5Pass = g5 ? g5.results.filter((r) => r.ok).length : 0
  const g5Total = g5 ? g5.results.length : 0
  check('Gate 5 Sentinel 三问答 22/22', g5Pass === 22 && g5Total === 22, `${g5Pass}/${g5Total}`)
  return { g3a: !!g3a, g3b: !!g3b, g3c: !!g3c, g4Pass, g4Total, g5Pass, g5Total }
}

async function runLogScan() {
  console.log('\n[gate6] 7. 日志扫描（全部隔离服务日志）')
  const glob = require('node:child_process').execSync(`find "${join(ROOT, 'recovery')}" -name '*.log' -type f`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const bad = []
  for (const f of glob) {
    const text = readFileSync(f, 'utf8')
    if (/loaded without registering/.test(text)) bad.push(f + ': loaded without registering')
    if (/Failed to load plugins/.test(text)) bad.push(f + ': Failed to load plugins')
  }
  check('无 loaded without registering / Failed to load plugins（全部日志）', bad.length === 0, bad.slice(0, 3).join(' ; '))
  return { scanned: glob.length, bad }
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const evidence = {}
  evidence.quality = await runQualityGates()
  evidence.pack = await runPack()
  evidence.identity = await runIdentity()
  evidence.coldStarts = await runColdStarts()
  evidence.installUninstall = await runPackagedInstallUninstall()
  evidence.historySummary = await runEvidenceSummary()
  evidence.logScan = await runLogScan()

  const failed = results.filter((r) => !r.ok)
  writeFileSync(join(EVIDENCE_DIR, 'gate6.json'), JSON.stringify({ at: new Date().toISOString(), results, evidence }, null, 2))
  console.log('\nSUMMARY: ' + (results.length - failed.length) + '/' + results.length + ' passed')
  console.log('EVIDENCE: ' + EVIDENCE_DIR + '/gate6.json')
  return failed.length === 0
}

try {
  const ok = await main()
  process.exitCode = ok ? 0 : 1
} catch (err) {
  console.error('[gate6] 致命错误: ' + (err && err.stack || err))
  process.exitCode = 1
} finally {
  for (const { proc, name } of started) {
    if (proc && proc.exitCode === null) {
      try { proc.kill('SIGTERM') } catch { /* ignore */ }
    }
  }
  await sleep(1000)
}
