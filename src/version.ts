/**
 * 插件版本：运行时从包根 package.json 读取（npm 包必含 package.json）。
 * lib/version.js → ../package.json = 包根；源码树与干净安装布局一致。
 */
import { readFileSync } from 'node:fs'

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

export const PLUGIN_VERSION: string = readVersion()
