#!/bin/bash
# 委托给 Node 实现（detached 启动，进程组独立）。参数同 {start|stop|status|log}。
exec node "$(cd "$(dirname "$0")" && pwd)/dev-profile.mjs" "$@"
