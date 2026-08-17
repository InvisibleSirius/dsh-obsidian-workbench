/**
 * DSH_HOME 隔离 + 身份迁移门禁模式测试（v1.0.0-rc.1）。
 * 覆盖：
 *  1. scripts/dsh-paths.sh：设置 DSH_HOME 时全部路径落在其下；未设置时才默认 ~/.dsh；
 *  2. 静态断言：release/rollback 脚本与 dev-profile.mjs 不存在绕过 DSH_HOME 的 ~/.dsh 硬编码；
 *  3. verify-plugin-identity.mjs --mode migration|strict：
 *     legacy profile → migration PASS / strict FAIL；
 *     canonical profile → strict PASS；
 *     第三身份 profile → migration FAIL。
 * 运行前提：npm run build 已生成 lib/*（verify 脚本含产物与 npm pack --dry-run 检查）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCOPED = '@dsh-external/dsh-obsidian-workbench'
const LEGACY = 'dsh-obsidian-workbench'

function makeProfile(dir, depName, bundleName, extraDeps = {}) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-test',
    private: true,
    dependencies: { [depName]: 'file:/tmp/fake-plugin.tgz', ...extraDeps },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', bundleName] } },
  }, null, 2))
  writeFileSync(join(dir, 'cordis.patch.yml'), '# test patch\n')
  return dir
}

function runVerify(mode, profileDir) {
  return spawnSync('node', [
    join(ROOT, 'scripts', 'verify-plugin-identity.mjs'),
    '--mode', mode, '--profile', profileDir,
  ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 })
}

test('dsh-paths.sh：DSH_HOME 设置时路径全部落在其下，未设置时默认 ~/.dsh', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'dsh-home-'))
  try {
    const script = `source "$1"; printf '%s\\n%s\\n%s\\n%s' "$DSH_ROOT" "$PROFILE_DIR" "$PROFILE_LOG" "$RELEASE_LOG"`
    const withHome = spawnSync('bash', ['-c', script, 'bash', join(ROOT, 'scripts', 'dsh-paths.sh')], {
      encoding: 'utf8',
      env: { ...process.env, DSH_HOME: fakeHome, PROFILE: 'canary' },
    })
    assert.equal(withHome.status, 0, withHome.stderr)
    const lines = withHome.stdout.trim().split('\n')
    assert.deepEqual(lines, [
      fakeHome,
      join(fakeHome, 'profiles', 'canary'),
      join(fakeHome, 'canary.log'),
      join(fakeHome, 'profiles', 'canary-release.log'),
    ])
    for (const p of lines) assert.ok(p.startsWith(fakeHome), `路径未隔离: ${p}`)

    const envNoHome = { ...process.env, PROFILE: 'canary' }
    delete envNoHome.DSH_HOME
    const withoutHome = spawnSync('bash', ['-c', script, 'bash', join(ROOT, 'scripts', 'dsh-paths.sh')], {
      encoding: 'utf8',
      env: envNoHome,
    })
    assert.equal(withoutHome.status, 0, withoutHome.stderr)
    const defLines = withoutHome.stdout.trim().split('\n')
    assert.equal(defLines[0], join(homedir(), '.dsh'))
    assert.equal(defLines[1], join(homedir(), '.dsh', 'profiles', 'canary'))
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('静态断言：发布/回滚/辅助脚本无绕过 DSH_HOME 的 ~/.dsh 硬编码', () => {
  for (const f of ['scripts/release-production.sh', 'scripts/rollback-production.sh']) {
    const text = readFileSync(join(ROOT, f), 'utf8')
    assert.ok(text.includes('source "$ROOT/scripts/dsh-paths.sh"'), f + ' 必须 source dsh-paths.sh')
    const badLines = text.split('\n').filter((l) => /\$HOME\/\.dsh|~\/.dsh/.test(l) && !l.trim().startsWith('#'))
    assert.deepEqual(badLines, [], f + ' 存在 ~/.dsh 硬编码: ' + badLines.join(' | '))
  }
  const devProfile = readFileSync(join(ROOT, 'scripts', 'dev-profile.mjs'), 'utf8')
  const hardcoded = devProfile.split('\n').filter((l) =>
    l.includes("join(homedir(), '.dsh')") && !l.includes('process.env.DSH_HOME'))
  assert.deepEqual(hardcoded, [], 'dev-profile.mjs 存在无 DSH_HOME 兜底的 ~/.dsh 路径: ' + hardcoded.join(' | '))
})

test('身份门禁模式：legacy → migration PASS / strict FAIL；canonical → strict PASS；第三身份 → FAIL', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-ident-'))
  try {
    const legacy = makeProfile(join(base, 'legacy'), LEGACY, LEGACY)
    const canonical = makeProfile(join(base, 'canonical'), SCOPED, SCOPED)
    const third = makeProfile(join(base, 'third'), LEGACY, LEGACY, { 'evil-obsidian-workbench-fork': '1.0.0' })

    const migLegacy = runVerify('migration', legacy)
    assert.equal(migLegacy.status, 0, 'migration 应接受 legacy profile:\n' + migLegacy.stdout + migLegacy.stderr)

    const strictLegacy = runVerify('strict', legacy)
    assert.equal(strictLegacy.status, 1, 'strict 必须拒绝 legacy profile:\n' + strictLegacy.stdout)

    const strictCanonical = runVerify('strict', canonical)
    assert.equal(strictCanonical.status, 0, 'strict 应接受 canonical profile:\n' + strictCanonical.stdout + strictCanonical.stderr)

    const migThird = runVerify('migration', third)
    assert.equal(migThird.status, 1, 'migration 必须拒绝第三身份:\n' + migThird.stdout)
    assert.match(migThird.stdout, /第三身份/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
