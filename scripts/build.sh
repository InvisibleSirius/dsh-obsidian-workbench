#!/bin/bash
# dsh-obsidian-workbench build script.
# 本机没有 dsh 源码 checkout（全局 npm 安装），因此从全局安装目录链接类型/依赖：
#   node_modules/@deepseek-ai/* -> $DSH_GLOBAL/node_modules/@deepseek-ai/*
# 然后用插件本地 devDependencies 的 tsc 编译 src → lib，tsdown 编译 client。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# 全局 dsh 安装位置探测
DSH_GLOBAL="${DSH_GLOBAL:-}"
if [ -z "$DSH_GLOBAL" ]; then
  for candidate in \
    "$HOME/.npm-global/lib/node_modules/@deepseek-ai/dsh" \
    "$HOME/.npm-global/lib/node_modules/@deepseek-ai/dsh" \
    "$(npm root -g 2>/dev/null)/@deepseek-ai/dsh"; do
    if [ -d "$candidate/node_modules/@deepseek-ai" ]; then DSH_GLOBAL="$candidate"; break; fi
  done
fi
if [ -z "$DSH_GLOBAL" ] || [ ! -d "$DSH_GLOBAL/node_modules/@deepseek-ai" ]; then
  echo "build: cannot locate the global @deepseek-ai/dsh install (set DSH_GLOBAL)" >&2
  exit 1
fi
echo "=== Using global dsh install: $DSH_GLOBAL ==="

link_pkg() {
  local name="$1"
  local target="$DSH_GLOBAL/node_modules/$name"
  local dest="node_modules/$name"
  if [ "$#" -ge 2 ]; then dest="node_modules/$2"; fi
  if [ ! -e "$target" ]; then
    echo "build: dependency missing in global install: $name" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$dest")"
  rm -rf "$dest"
  node -e "
    const fs = require('fs');
    const path = require('path');
    fs.symlinkSync(path.resolve(process.argv[1]), path.resolve(process.argv[2]), 'dir');
  " "$target" "$dest"
}

mkdir -p node_modules/@deepseek-ai
for pkg in \
  "@deepseek-ai/dsh-tools" \
  "@deepseek-ai/dsh-llm" \
  "@deepseek-ai/dsh-session" \
  "@deepseek-ai/dsh-agent" \
  "@deepseek-ai/dsh-settings" \
  "@deepseek-ai/dsh-client-ui-slots" \
  "@deepseek-ai/dsh-client-runtime" \
  "@deepseek-ai/dsh-host-webserver" \
  "@deepseek-ai/dsh-user-approval" \
  "@deepseek-ai/dsh-scope"; do
  link_pkg "$pkg"
done
link_pkg "@deepseek-ai/cordis" "@deepseek-ai/cordis"
link_pkg "@deepseek-ai/schemastery" "@deepseek-ai/schemastery"
link_pkg "@deepseek-ai/cosmokit" "@deepseek-ai/cosmokit"
link_pkg "@deepseek-ai/cordis" "cordis"
link_pkg "@deepseek-ai/schemastery" "schemastery"
link_pkg "@deepseek-ai/cosmokit" "cosmokit"
link_pkg "react" "react"
link_pkg "react-dom" "react-dom"

echo "=== Compiling src -> lib (host) ==="
./node_modules/.bin/tsc -p tsconfig.json

if [ "${1:-}" = "--host-only" ]; then
  echo "=== Host-only build complete ==="
  exit 0
fi

echo "=== Building client bundle ==="
./node_modules/.bin/tsdown
node --check obsidian-companion/main.js
echo "=== Build complete ==="
