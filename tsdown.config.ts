import { fileURLToPath } from 'node:url'
import type { UserConfig } from 'tsdown'

// 必须与 cordis.patch.yml 的 name（即 web 启动清单里的插件 id）一致，
// 否则 client-modules 会报 "loaded without registering" 并阻断整个插件引导。
// Gate 6 修复：name 改为 npm 包名 '@dsh-external/dsh-obsidian-workbench'
// （dsh plugin add 按该 scoped 名安装，loader import(name) 才能解析；
// 裸名 'dsh-obsidian-workbench' 只靠 link 环境存在，干净安装必挂）。
const PLUGIN_ID = '@dsh-external/dsh-obsidian-workbench'

const CLIENT_EXTERNALS = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-runtime/client',
]

const clientBundle: UserConfig = {
  entry: { client: 'src/client/index.ts' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: true,
  clean: false,
  alias: {
    'node:process': fileURLToPath(new URL('./src/client/node-shims/process.ts', import.meta.url)),
    'node:path': fileURLToPath(new URL('./src/client/node-shims/path.ts', import.meta.url)),
    'node:url': fileURLToPath(new URL('./src/client/node-shims/url.ts', import.meta.url)),
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
  },
  deps: {
    neverBundle: [...CLIENT_EXTERNALS],
    alwaysBundle: (id: string) => !CLIENT_EXTERNALS.includes(id),
  },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: 'window.__ModuleLoader__.load({ id: ' + JSON.stringify(PLUGIN_ID) + ', factory: (require) => {',
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    codeSplitting: false,
  },
}

export default [clientBundle] satisfies UserConfig[]
