#!/usr/bin/env node
/**
 * alpha.3 验收截图（dev-only）：
 * 1) 构建展示页 bundle（真实组件 + 真实 store 状态机注入）；
 * 2) 生成 showcase.html；
 * 3) headless Chrome 各截一张明色 / 暗色全页图到 recovery/alpha3-evidence/。
 * 边界：不触碰 3080、不连接真实 Vault、不读取任何凭据。
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE = join(ROOT, 'recovery', 'alpha3-evidence')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

mkdirSync(EVIDENCE, { recursive: true })

console.log('== build showcase bundle ==')
const build = spawnSync(process.execPath, [
  join(ROOT, 'node_modules', 'tsdown', 'dist', 'run.mjs'),
  '-c', join(ROOT, 'scripts', 'dev', 'tsdown.showcase.config.ts'),
], { cwd: ROOT, encoding: 'utf8', timeout: 180_000 })
if (build.status !== 0) {
  console.error(build.stdout + build.stderr)
  process.exit(1)
}
console.log(build.stdout.split('\n').filter((l) => l.includes('showcase') || l.includes('Build')).slice(-4).join('\n'))

writeFileSync(join(EVIDENCE, 'showcase.html'), `<!doctype html>
<html data-theme="light">
<head>
<meta charset="utf-8">
<title>alpha.3 showcase</title>
</head>
<body>
<div id="root"></div>
<script src="showcase.js"></script>
</body>
</html>
`)

const url = 'file://' + join(EVIDENCE, 'showcase.html')
const shot = (theme, file) => {
  console.log('== capture ' + theme + ' ==')
  const out = join(EVIDENCE, file)
  const res = spawnSync(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--user-data-dir=' + join('/tmp', 'chrome-alpha3-' + theme),
    '--window-size=1240,2450',
    '--virtual-time-budget=5000',
    '--screenshot=' + out,
    url + '?theme=' + theme,
  ], { encoding: 'utf8', timeout: 90_000 })
  if (res.status !== 0) {
    console.error('chrome failed: ' + (res.stderr || res.stdout).slice(0, 500))
    process.exit(1)
  }
  console.log('saved ' + out)
}

shot('light', 'alpha3-light.png')
shot('dark', 'alpha3-dark.png')
console.log('== done: ' + EVIDENCE + ' ==')
