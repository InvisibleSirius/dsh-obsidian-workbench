#!/usr/bin/env node
/**
 * 插件身份契约校验（Gate 1；Gate 6 修订）。
 *   PACKAGE_NAME = '@dsh-external/dsh-obsidian-workbench'（npm 包名 = loader insert.name = client banner id）
 *   PLUGIN_ID    = 'dsh-obsidian-workbench'（历史短名，仅作别名兼容）
 *   HOST_NAME    = 'obsidian-workbench'（Host 导出 name = cordis.patch.yml insert.id）
 *
 * Gate 6 修订：insert.name 与 client banner id 改为 PACKAGE_NAME（scoped），
 * 因为 dsh plugin add 按 scoped 名安装；裸名只靠 link 环境存在，干净安装必挂。
 *
 * 用法：
 *   node scripts/verify-plugin-identity.mjs                 # 本地产物 + 生产 profile 只读比对
 *   node scripts/verify-plugin-identity.mjs --profile <dir> # 指定 profile 目录
 *   node scripts/verify-plugin-identity.mjs --live <url>    # 同时在线校验 boot entries 期待 ID
 *   node scripts/verify-plugin-identity.mjs --mode migration|strict
 *
 * 模式（v1.0.0-rc.1 身份迁移门禁）：
 *   migration（发布前 preflight）：live Boot Entry 允许 legacy 短名（PLUGIN_ID）或
 *     canonical scoped 名（PACKAGE_NAME）；服务必须可达且确为目标工作台；
 *     拒绝无法解释的第三个 obsidian-workbench 身份；本地产物始终严格 scoped。
 *   strict（安装后/重启后）：package.json.name / cordis.patch.yml insert.name /
 *     client banner / profile dependencies / bundles / live Boot Entry / Client URL
 *     全部必须 canonical scoped 名；出现 legacy 即 FAIL。
 *   默认（不传 --mode）：本地产物严格；profile 允许两种形态；live 要求 scoped
 *     （网络不可达按 SKIP 处理，除非 --strict-network）。
 *
 * 任何一项不一致 → exit 1；默认模式网络类检查不可达 → 标记 SKIP 但默认不失败
 * （除非 --strict-network）；migration/strict 模式 --live 不可达一律 FAIL。
 */
import { readFileSync, existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(ROOT)

const PACKAGE_NAME = '@dsh-external/dsh-obsidian-workbench'
const PLUGIN_ID = 'dsh-obsidian-workbench'
const HOST_NAME = 'obsidian-workbench'
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

const args = process.argv.slice(2)
function argValue(flag) {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : null
}
const profileArg = argValue('--profile')
const liveUrl = argValue('--live')
const strictNetwork = args.includes('--strict-network')
const mode = argValue('--mode') || 'default'
if (!['default', 'migration', 'strict'].includes(mode)) {
  console.error('未知 --mode：' + mode + '（可选 default|migration|strict）')
  process.exit(2)
}
const PROFILE_DIR = resolve(profileArg || join(DSH_HOME, 'profiles', 'web'))

const failures = []
const notes = []
function check(label, ok, detail) {
  if (ok) {
    console.log('  PASS  ' + label)
  } else {
    failures.push(label)
    console.log('  FAIL  ' + label + (detail ? ' — ' + detail : ''))
  }
}

// 简单 YAML 提取（仅限本插件的小型 patch 文件，不引入 yaml 依赖）
function extractInsertEntries(yamlText) {
  const entries = []
  const lines = yamlText.split(/\r?\n/)
  let inInsert = false
  for (const line of lines) {
    const t = line.trim()
    if (t === '- insert:') { inInsert = true; continue }
    if (inInsert && /^-/.test(t) && !/^-\s+id:/.test(t)) { inInsert = false; continue }
    if (!inInsert) continue
    const idM = t.match(/^-\s+id:\s*(?:'([^']*)'|"([^"]*)"|(\S+))\s*$/)
    if (idM) entries.push({ id: idM[1] ?? idM[2] ?? idM[3], name: null })
    const nameM = line.match(/^\s+name:\s*(?:'([^']*)'|"([^"]*)"|(\S+))\s*$/)
    if (nameM && entries.length) entries[entries.length - 1].name = nameM[1] ?? nameM[2] ?? nameM[3]
  }
  return entries
}

console.log('== 插件身份契约 ==')
console.log('   模式: ' + mode)
console.log('   项目根: ' + ROOT)
console.log('   目标 profile: ' + PROFILE_DIR)

// 1. package.json.name
let pkg
try {
  pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
} catch (error) {
  check('package.json 可解析', false, String(error))
  pkg = null
}
if (pkg) {
  check('package.json.name === PACKAGE_NAME', pkg.name === PACKAGE_NAME, 'actual=' + pkg.name)
}

// 2. cordis.patch.yml：insert.id = HOST_NAME，insert.name = PACKAGE_NAME（Gate 6 修复后）
try {
  const patchText = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  const entries = extractInsertEntries(patchText)
  const target = entries.find((e) => e.id === PACKAGE_NAME || e.name === PACKAGE_NAME || e.id === HOST_NAME || e.id === PLUGIN_ID || e.name === PLUGIN_ID)
  check('cordis.patch.yml 含 insert 条目', !!target, 'entries=' + JSON.stringify(entries))
  if (target) {
    check('cordis.patch.yml insert.id === HOST_NAME', target.id === HOST_NAME, 'actual=' + target.id)
    check('cordis.patch.yml insert.name === PACKAGE_NAME', target.name === PACKAGE_NAME, 'actual=' + target.name)
  }
} catch (error) {
  check('cordis.patch.yml 可读', false, String(error))
}

// 3. 构建产物存在性（main / exports / files 指向真实产物）
for (const f of ['lib/index.js', 'lib/client.js', 'lib/types/index.d.ts', 'lib/types/client/index.d.ts']) {
  check('构建产物存在: ' + f, existsSync(join(ROOT, f)))
}
if (pkg) {
  check('main 指向真实产物', !!pkg.main && existsSync(join(ROOT, pkg.main)), 'main=' + pkg.main)
  const dotDefault = pkg.exports?.['.']?.default || ''
  check('exports["."].default 指向真实产物', existsSync(join(ROOT, dotDefault)), 'default=' + dotDefault)
  const clientDefault = pkg.exports?.['./client']?.default || ''
  check('exports["./client"].default 指向真实产物', existsSync(join(ROOT, clientDefault)), 'default=' + clientDefault)
  check('files 含 lib / cordis.patch.yml / README.md',
    Array.isArray(pkg.files) && pkg.files.includes('lib') && pkg.files.includes('cordis.patch.yml') && pkg.files.includes('README.md'),
    'files=' + JSON.stringify(pkg.files))
}

// 4. Host 导出 name === HOST_NAME
try {
  const hostBundle = readFileSync(join(ROOT, 'lib/index.js'), 'utf8')
  const re = new RegExp("name\\s*=\\s*['\"]" + HOST_NAME + "['\"]")
  check('Host 导出 name === HOST_NAME', re.test(hostBundle))
} catch (error) {
  check('lib/index.js 可读', false, String(error))
}

// 5. Client Bundle banner 注册 ID === PACKAGE_NAME（Gate 6 后与 loader name 一致）
try {
  const clientBundle = readFileSync(join(ROOT, 'lib/client.js'), 'utf8')
  const bannerOk = new RegExp("__ModuleLoader__\\.load\\(\\s*\\{\\s*id:\\s*['\"]" + PACKAGE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "['\"]").test(clientBundle)
  check('Client banner 注册 ID === PACKAGE_NAME', bannerOk)
} catch (error) {
  check('lib/client.js 可读', false, String(error))
}

// 6. tsdown 配置中的 PLUGIN_ID（源码层，防手工改产物）
try {
  const tsdownSrc = readFileSync(join(ROOT, 'tsdown.config.ts'), 'utf8')
  const m = tsdownSrc.match(/const PLUGIN_ID = ["']([^"']+)["']/)
  check('tsdown.config.ts PLUGIN_ID === PACKAGE_NAME', m?.[1] === PACKAGE_NAME, 'actual=' + m?.[1])
} catch (error) {
  check('tsdown.config.ts 可读', false, String(error))
}

// 7. profile 比对（只读；默认生产 web profile）
try {
  const profilePkg = JSON.parse(readFileSync(join(PROFILE_DIR, 'package.json'), 'utf8'))
  const bundles = profilePkg?.dsh?.profile?.bundles ?? []
  const deps = profilePkg?.dependencies ?? {}
  const isOurs = (n) => typeof n === 'string' && n.includes('obsidian-workbench')
  const thirdBundles = bundles.filter((b) => isOurs(b) && b !== PACKAGE_NAME && b !== PLUGIN_ID)
  const thirdDeps = Object.keys(deps).filter((d) => isOurs(d) && d !== PACKAGE_NAME && d !== PLUGIN_ID)
  check('profile 无第三身份（bundles）', thirdBundles.length === 0, 'unknown=' + JSON.stringify(thirdBundles))
  check('profile 无第三身份（dependencies）', thirdDeps.length === 0, 'unknown=' + JSON.stringify(thirdDeps))
  const bundlesHasCanonical = bundles.includes(PACKAGE_NAME)
  const bundlesHasLegacy = bundles.includes(PLUGIN_ID)
  const depsHasCanonical = PACKAGE_NAME in deps
  const depsHasLegacy = PLUGIN_ID in deps
  if (mode === 'strict') {
    check('profile bundles 仅含 PACKAGE_NAME（strict）', bundlesHasCanonical && !bundlesHasLegacy,
      'bundles=' + JSON.stringify(bundles))
    check('profile dependencies 仅含 PACKAGE_NAME（strict）', depsHasCanonical && !depsHasLegacy,
      'deps=' + Object.keys(deps).join(','))
  } else {
    // migration / default：加载器 ID（patch name）= PACKAGE_NAME；npm 依赖名可为 PACKAGE_NAME 或 PLUGIN_ID 别名。
    check('profile bundles 含 PACKAGE_NAME 或 PLUGIN_ID',
      bundlesHasCanonical || bundlesHasLegacy, 'bundles=' + JSON.stringify(bundles))
    check('profile dependencies 含 PACKAGE_NAME 或 PLUGIN_ID',
      depsHasCanonical || depsHasLegacy, 'deps=' + Object.keys(deps).join(','))
  }
  const depRef = deps[PACKAGE_NAME] ?? deps[PLUGIN_ID] ?? null
  if (depRef) {
    if (typeof depRef === 'string' && depRef.startsWith('link:')) {
      let target = depRef.slice('link:'.length)
      try {
        target = realpathSync(resolve(PROFILE_DIR, target))
        check('profile link 依赖指向本项目根', target === realpathSync(ROOT), 'target=' + target)
      } catch (error) {
        check('profile link 依赖可解析', false, String(error))
      }
    } else {
      notes.push('profile 依赖为版本引用 ' + JSON.stringify(depRef) + '（link 检查跳过）')
    }
  }
} catch (error) {
  check('profile 可读: ' + PROFILE_DIR, false, String(error))
}

// 8. /dsh-client-modules 期待 ID（在线，可选）
if (liveUrl) {
  const networkHardFail = mode !== 'default' || strictNetwork
  try {
    // 8a. 服务可达 + 确为目标工作台（migration/strict 必查）
    if (mode === 'migration' || mode === 'strict') {
      try {
        const healthRes = await fetch(new URL('/obsidian-workbench/health', liveUrl))
        const healthBody = await healthRes.json()
        check('工作台服务可达（/obsidian-workbench/health）', healthRes.status === 200 && healthBody?.ok === true,
          'status=' + healthRes.status)
        check('health service 确为目标工作台',
          healthBody?.service === PLUGIN_ID || healthBody?.service === PACKAGE_NAME,
          'service=' + String(healthBody?.service))
      } catch (error) {
        check('工作台服务可达（/obsidian-workbench/health）', false, String(error))
      }
    }
    const html = await (await fetch(liveUrl)).text()
    // 直接解析 window.__DSH_BOOT__ JSON，避免脆弱的正则提取
    const bootMatch = html.match(/window\.__DSH_BOOT__\s*=\s*(\{.*?\})\s*<\/script>/s)
    const boot = bootMatch ? JSON.parse(bootMatch[1]) : null
    const entries = Array.isArray(boot?.entries) ? boot.entries : []
    const isOurs = (e) => String(e?.id ?? '').includes('obsidian-workbench')
    const entry = entries.find((e) => e.id === PACKAGE_NAME)
    const legacyEntry = entries.find((e) => e.id === PLUGIN_ID)
    const thirdEntries = entries.filter((e) => isOurs(e) && e.id !== PACKAGE_NAME && e.id !== PLUGIN_ID)
    check('boot entries 无第三身份', thirdEntries.length === 0,
      'unknown=' + thirdEntries.map((e) => e.id).join(','))
    if (mode === 'strict' && legacyEntry) {
      check('boot entries 不含 legacy 短名（strict）', false, 'legacy id=' + PLUGIN_ID)
    }
    if (!entry && !(mode === 'migration' && legacyEntry)) {
      check('boot entries 含期待身份 (' + liveUrl + ')', false,
        'entry not found（entries=' + entries.length + ', mode=' + mode + '）')
    } else {
      check('boot entries 含期待身份' + (entry ? '（canonical scoped）' : '（legacy，migration 模式允许）'), true)
      if (entry) {
        check('boot url 指向 /plugins/<PACKAGE_NAME>/client.js',
          String(entry.url || '').includes('/plugins/' + PACKAGE_NAME + '/client.js'), 'url=' + entry.url)
        try {
          const clientText = await (await fetch(new URL(entry.url, liveUrl))).text()
          const bannerOk = new RegExp('__ModuleLoader__\\.load\\(\\s*\\{\\s*id:\\s*[\'\"]' + PACKAGE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\'\"]').test(clientText)
          check('在线 client bundle banner 注册 PACKAGE_NAME', bannerOk)
        } catch (error) {
          check('在线 client bundle 可读取', false, String(error))
        }
      } else {
        notes.push('live Boot Entry 为 legacy 短名 ' + PLUGIN_ID + '（migration 模式允许，strict 将拒绝）')
      }
    }
  } catch (error) {
    if (networkHardFail) {
      check('boot 在线校验 (' + liveUrl + ')', false, String(error))
    } else {
      console.log('  SKIP boot 在线校验 (' + liveUrl + ') — ' + String(error).slice(0, 120))
      notes.push('boot 在线校验 SKIP（网络不可达）')
    }
  }
} else {
  console.log('  SKIP boot 在线校验 — 未传 --live <url>')
  notes.push('boot 在线校验 SKIP（未指定 --live）')
}

// 9. npm pack --dry-run：发布包必须包含 Host/Client Bundle 与 patch
try {
  const pack = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 })
  if (pack.status !== 0) {
    check('npm pack --dry-run 成功', false, (pack.stderr || pack.stdout).slice(0, 200))
  } else {
    const parsed = JSON.parse(pack.stdout)
    const files = parsed?.[0]?.files?.map((f) => f.path) ?? []
    for (const want of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'package.json']) {
      check('发布包含 ' + want, files.includes(want), 'packed=' + files.length + ' files')
    }
    check('发布包不含 node_modules', !files.some((f) => f.startsWith('node_modules/')))
  }
} catch (error) {
  check('npm pack --dry-run 可执行', false, String(error))
}

console.log('')
if (failures.length) {
  console.log('FAILED (' + failures.length + '):')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
console.log('OK: 身份契约全部一致' + (notes.length ? '（' + notes.join('; ') + '）' : ''))
