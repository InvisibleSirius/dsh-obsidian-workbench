#!/bin/bash
# obsidian-dev 隔离开发 Profile 生命周期助手（Gate 2+）。
# 生产 profile（web @ 3080）绝不在此脚本触及；仅操作 ~/.dsh/profiles/obsidian-dev。
set -euo pipefail

PROFILE=obsidian-dev
PORT=3180
HOST=127.0.0.1
LOG="$HOME/.dsh/obsidian-dev.log"
PID_FILE="$HOME/.dsh/obsidian-dev.pid"

cmd="${1:-status}"
case "$cmd" in
  start)
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
      echo "obsidian-dev already running (pid $(cat "$PID_FILE"))"
      exit 0
    fi
    rm -f "$PID_FILE"
    nohup dsh --profile "$PROFILE" --host "$HOST" --port "$PORT" >> "$LOG" 2>&1 &
    echo $! > "$PID_FILE"
    for i in 1 2 3 4 5 6 7 8 9 10; do
      if curl -s -o /dev/null --max-time 2 "http://$HOST:$PORT/"; then
        echo "obsidian-dev started (pid $(cat "$PID_FILE")) http://$HOST:$PORT"
        exit 0
      fi
      sleep 1
    done
    echo "obsidian-dev did not come up; tail of $LOG:" >&2
    tail -20 "$LOG" >&2
    exit 1
    ;;
  stop)
    if [ -f "$PID_FILE" ]; then
      kill "$(cat "$PID_FILE")" 2>/dev/null || true
      rm -f "$PID_FILE"
    fi
    echo "obsidian-dev stopped"
    ;;
  status)
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
      echo "obsidian-dev running (pid $(cat "$PID_FILE"))"
      curl -s -o /dev/null -w "http://$HOST:$PORT -> %{http_code}\n" --max-time 3 "http://$HOST:$PORT/" || true
    else
      echo "obsidian-dev not running"
    fi
    ;;
  log)
    tail -40 "$LOG"
    ;;
  *)
    echo "usage: $0 {start|stop|status|log}" >&2
    exit 2
    ;;
esac
