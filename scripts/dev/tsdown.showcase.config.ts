/**
 * alpha.3 验收展示页构建配置（dev-only，不进入发布管线）。
 * 产物：recovery/alpha3-evidence/showcase.js（iife，自包含 react）。
 * 用法：tsdown -c scripts/dev/tsdown.showcase.config.ts
 */
import { fileURLToPath } from 'node:url'
import type { UserConfig } from 'tsdown'

const showcaseBundle: UserConfig = {
  entry: { showcase: fileURLToPath(new URL('./alpha3-showcase-entry.ts', import.meta.url)) },
  outDir: fileURLToPath(new URL('../../recovery/alpha3-evidence', import.meta.url)),
  format: 'iife',
  platform: 'browser',
  dts: false,
  sourcemap: false,
  clean: false,
  outputOptions: {
    entryFileNames: 'showcase.js',
  },
}

export default [showcaseBundle] satisfies UserConfig[]
