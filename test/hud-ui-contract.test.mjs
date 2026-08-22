/** Static release contracts for the two HUD surfaces and right-edge close affordance. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

function loadCompanionSecurityHelpers() {
  const source = read('../obsidian-companion/main.js')
  const instrumented = source.replace(
    'module.exports = DshObsidianHudPlugin',
    'module.exports = { normalizeLocalServerUrl, readPairingToken }',
  )
  const nativeRequire = createRequire(import.meta.url)
  const sandbox = {
    Buffer,
    URL,
    clearTimeout,
    console,
    module: { exports: {} },
    process,
    setTimeout,
    require(id) {
      if (id === 'obsidian') {
        return {
          addIcon() {},
          MarkdownRenderer: {},
          MarkdownView: class {},
          Notice: class {},
          Plugin: class {},
          PluginSettingTab: class {},
          Setting: class {},
          requestUrl() {},
          setIcon() {},
        }
      }
      return nativeRequire(id)
    },
  }
  vm.runInNewContext(instrumented, sandbox, { filename: 'obsidian-companion/main.js' })
  return sandbox.module.exports
}

test('right document drawer has an always-visible manual collapse handle in dock and focus modes', () => {
  const workbench = read('../src/client/ui/Workbench.tsx')
  const styles = read('../src/client/styles/workspace.ts')
  assert.match(workbench, /function RightCollapseHandle/)
  assert.equal((workbench.match(/React\.createElement\(RightCollapseHandle\)/g) || []).length, 2)
  assert.match(workbench, /aria-label': '向右收起笔记栏'/)
  assert.match(styles, /\.obw-drawer-collapse-right/)
})

test('Harness HUD exposes Notion-style modes, slash commands, state, citations and guarded Diff without a blocking command palette', () => {
  const hud = read('../src/client/ui/Hud.tsx')
  const input = read('../src/client/ui/InputButton.tsx')
  const styles = read('../src/client/styles/workspace.ts')
  for (const label of ['总结', '解释', '找矛盾', '提取待办']) assert.ok(hud.includes(label))
  assert.match(hud, /event\.code === 'Space'/)
  assert.match(hud, /addEventListener\('keydown', onKey, true\)/)
  assert.match(hud, /if \(snap\.hudOpen\)[\s\S]*toggleHud\(false\)[\s\S]*toggleHud\(true\)/)
  assert.doesNotMatch(hud, /toLocaleLowerCase\(\) === 'k'/)
  assert.doesNotMatch(hud, /obw-hud-palette/)
  assert.doesNotMatch(hud, /⌘K/)
  assert.match(hud, /externalContext \?\? workbenchContext/)
  assert.match(hud, /localHudResult/)
  assert.match(hud, /MarkdownReader/)
  assert.match(hud, /最近任务/)
  assert.match(hud, /编辑选区/)
  assert.match(hud, /快速捕获/)
  assert.match(hud, /确认写入/)
  assert.match(hud, /matchingSlashCommands/)
  assert.match(hud, /clampHudSize/)
  assert.match(hud, /extractCitations/)
  assert.match(hud, /readerBack/)
  assert.match(hud, /DeepSeekWhale/)
  assert.doesNotMatch(hud, /✦/)
  assert.match(styles, /obw-whale-think-bob/)
  assert.match(styles, /\.obw-deepseek-whale\s*\{[^}]*--dsw-alias-brand-primary-new-colorprimary-new-color[^}]*#4176e6/)
  assert.match(styles, /\.obw-deepseek-whale::before\s*\{[^}]*top:\s*-5px;[^}]*left:\s*45%/)
  assert.match(styles, /\.obw-deepseek-whale::after\s*\{[^}]*top:\s*1px;[^}]*left:\s*60%/)
  assert.doesNotMatch(styles, /\.obw-deepseek-whale::(?:before|after)\s*\{[^}]*right:/)
  assert.match(styles, /obw-whale-thought-bubble[\s\S]*?translate\(-2px,\s*-5px\)/)
  assert.match(styles, /prefers-reduced-motion:[\s\S]*obw-deepseek-whale/)
  assert.doesNotMatch(hud, /replaceRange\(/)
  assert.match(input, /inputState\.draft\.trim\(\)/)
  assert.match(input, /inputState\.draft !== hudSubmission\.question/)
  assert.match(input, /markHudSubmitted/)
  assert.match(input, /inputActions\?\.submit\(\)/)
  assert.match(styles, /\.obw-hud-answer[^\n]+background:\s*var\(--dsw-alias-bg-layer-1,\s*#fff\)/)
  assert.doesNotMatch(styles, /\.obw-hud-answer[^\n]+--dsw-alias-bg-layer-0/)
})

test('Obsidian companion exposes selection menu and routes all edits through guarded proposals', () => {
  const main = read('../obsidian-companion/main.js')
  const styles = read('../obsidian-companion/styles.css')
  const manifest = JSON.parse(read('../obsidian-companion/manifest.json'))
  const pkg = JSON.parse(read('../package.json'))
  assert.equal(manifest.version, pkg.version)
  assert.equal(manifest.isDesktopOnly, true)
  assert.match(main, /active-leaf-change/)
  assert.match(main, /getActiveViewOfType\(MarkdownView\)/)
  assert.match(main, /editor\.getSelection\(\)/)
  assert.match(main, /headers: \{ authorization: `Bearer \$\{token\}` \}/)
  assert.match(main, /normalizeLocalServerUrl/)
  assert.match(main, /hostname === '127\.0\.0\.1'/)
  assert.match(main, /url\.protocol !== 'http:' \|\| !loopback/)
  assert.match(main, /path\.basename\(tokenFile\) !== 'bridge-token'/)
  assert.match(main, /info\.isSymbolicLink\(\)/)
  assert.match(main, /\(info\.mode & 0o777\) !== 0o600/)
  assert.match(main, /info\.uid !== process\.getuid\(\)/)
  assert.match(main, /dsh-selection-ai-menu/)
  assert.match(main, /external-proposal/)
  assert.match(main, /external-approval/)
  assert.match(main, /renderApproval/)
  assert.match(main, /允许一次/)
  assert.match(main, /拒绝/)
  assert.match(main, /approval\.status !== 'pending'/)
  assert.match(main, /确认写入/)
  assert.doesNotMatch(main, /openPalette/)
  assert.doesNotMatch(main, /dsh-hud-palette/)
  assert.doesNotMatch(main, /⌘K/)
  assert.match(main, /beginResize/)
  assert.match(main, /addIcon\(DEEPSEEK_WHALE_ICON_ID/)
  assert.match(main, /DEEPSEEK_THINKING_STATUSES/)
  assert.doesNotMatch(main, /['"]sparkles['"]|✦/)
  assert.match(styles, /dsh-whale-think-bob/)
  assert.match(styles, /\.dsh-deepseek-whale\s*\{[^}]*color:\s*#4176e6/)
  assert.match(styles, /\.theme-dark \.dsh-deepseek-whale\s*\{[^}]*color:\s*#5686fe/)
  assert.match(styles, /\.dsh-deepseek-whale::before\s*\{[^}]*top:\s*-5px;[^}]*left:\s*45%/)
  assert.match(styles, /\.dsh-deepseek-whale::after\s*\{[^}]*top:\s*1px;[^}]*left:\s*60%/)
  assert.doesNotMatch(styles, /\.dsh-deepseek-whale::(?:before|after)\s*\{[^}]*right:/)
  assert.match(styles, /dsh-whale-thought-bubble[\s\S]*translate\(-2px,\s*-5px\)/)
  assert.match(main, /activeRequest\?\.status === 'complete' && text === '回答完成'/)
  assert.match(main, /dsh-hud-status-complete/)
  assert.match(styles, /\.dsh-hud-status-complete[\s\S]*color: #397ee8[\s\S]*dsh-status-complete-loading/)
  assert.match(styles, /@keyframes dsh-status-complete-loading/)
  assert.match(styles, /prefers-reduced-motion:[\s\S]*dsh-hud-status-complete/)
  assert.match(styles, /prefers-reduced-motion:[\s\S]*dsh-deepseek-whale/)
  assert.match(main, /togglePin/)
  assert.match(main, /parseCitations/)
  assert.match(main, /setAttribute\('popover', 'manual'\)/)
  assert.match(main, /promoteHudToTopLayer\(true\)/)
  assert.match(main, /showPopover\(\)/)
  assert.match(main, /hidePopover\(\)/)
  assert.match(main, /new MutationObserver/)
  assert.match(main, /HUD_COVERING_OVERLAY_SELECTOR/)
  assert.match(main, /captureExternalFocus\(\)/)
  assert.match(main, /restoreExternalFocus\(focusSnapshot\)/)
  assert.match(main, /nodeUsesBrowserTopLayer\(node\)/)
  assert.match(main, /promoteHudToTopLayer\(forcePromotion\)/)
  assert.match(main, /event\.key === 'Escape'[\s\S]*!document\.querySelector\(HUD_COVERING_OVERLAY_SELECTOR\)[\s\S]*this\.hudEl\.contains\(document\.activeElement\)/)
  assert.match(main, /id: 'toggle-dsh-ai-hud'/)
  assert.match(main, /hotkeys: \[[\s\S]*modifiers: \['Mod', 'Shift'\], key: 'H'[\s\S]*modifiers: \['Mod', 'Shift'\], key: 'Space'/)
  assert.match(main, /hotkey === 'h' \|\| event\.code === 'Space'/)
  assert.match(main, /toggleHudFromShortcut\(\)[\s\S]*now - this\.lastHudShortcutAt < 250/)
  assert.match(styles, /\.dsh-hud\[popover\]:popover-open/)
  assert.match(styles, /z-index:\s*2147483000/)
  assert.match(styles, /\.dsh-hud-approval/)
  assert.match(styles, /\.dsh-hud-answer\s*\{[\s\S]*?background:\s*var\(--background-primary\)/)
  assert.doesNotMatch(main, /editor\.replaceRange\(/)
  assert.doesNotMatch(main, /替换原选区/)
  assert.match(main, /只有点击发送后/)
})

test('Obsidian companion enforces loopback URLs and hardened pairing-token files at runtime', async (t) => {
  const { normalizeLocalServerUrl, readPairingToken } = loadCompanionSecurityHelpers()
  assert.equal(normalizeLocalServerUrl('http://127.0.0.1:3180/'), 'http://127.0.0.1:3180')
  assert.equal(normalizeLocalServerUrl('http://localhost:3080'), 'http://localhost:3080')
  assert.equal(normalizeLocalServerUrl('http://[::1]:3180'), 'http://[::1]:3180')
  for (const rejected of [
    'https://127.0.0.1:3180',
    'http://example.com:3180',
    'http://user:password@127.0.0.1:3180',
    'http://127.0.0.1:3180/api',
    'http://127.0.0.1:3180/?token=leak',
    'http://127.0.0.1:3180/#fragment',
  ]) assert.throws(() => normalizeLocalServerUrl(rejected))

  // The runtime deliberately rejects token files outside the current user's
  // home directory. Keep this fixture inside that boundary so the remaining
  // permission and symlink assertions exercise the intended checks.
  const dir = mkdtempSync(join(homedir(), '.dsh-hud-token-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const tokenFile = join(dir, 'bridge-token')
  const token = 'a'.repeat(64)
  writeFileSync(tokenFile, token + '\n', { mode: 0o600 })
  assert.equal((await readPairingToken(tokenFile)).token, token)

  chmodSync(tokenFile, 0o644)
  await assert.rejects(readPairingToken(tokenFile), /0600/)

  unlinkSync(tokenFile)
  const actual = join(dir, 'actual-token')
  writeFileSync(actual, token + '\n', { mode: 0o600 })
  symlinkSync(actual, tokenFile)
  await assert.rejects(readPairingToken(tokenFile), /符号链接/)
})
