/**
 * lint：对打包产物的全部 JS 做语法校验（node --check）。
 * 本项目基线未配置 eslint；此脚本作为发布门禁的语法层 lint。
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { walk(p); continue }
    if (p.endsWith('.js')) files.push(p)
  }
}
walk(join(ROOT, 'lib'))
files.push(join(ROOT, 'obsidian-companion', 'main.js'))
let failed = 0
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' })
  } catch (e) {
    failed += 1
    console.error('lint FAIL: ' + f)
  }
}
console.log('lint: ' + files.length + ' files checked, ' + failed + ' failed')
if (failed > 0) process.exit(1)
