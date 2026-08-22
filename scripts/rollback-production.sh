#!/bin/bash
# rollback-production.sh — 回滚生产 profile 到最近一次 release 备份并重启验证。
# 环境覆盖同 release-production.sh：DSH_PROFILE / DSH_HOME / WEB_URL / RESTART_MODE / DSH_PORT。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
WEB_URL="${WEB_URL:-http://127.0.0.1:3080}"
RESTART_MODE="${RESTART_MODE:-launchctl}"
LAUNCH_LABEL="${DSH_LAUNCH_LABEL:-local.deepseek-harness-web}"
PORT="${DSH_PORT:-3180}"
# DSH_HOME 隔离：DSH_ROOT / PROFILE_DIR / PROFILE_LOG / RELEASE_LOG
source "$ROOT/scripts/dsh-paths.sh"
LOG="$RELEASE_LOG"
BACKUP_ROOT="$ROOT/backups/web-profile"
BACKUP_DIR="${1:-$(ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | head -1)}"

if [ -z "$BACKUP_DIR" ] || [ ! -d "$BACKUP_DIR" ]; then
  echo "rollback: 找不到备份目录（参数 1 可指定，默认取最新）。" >&2
  exit 2
fi
BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd)"
echo "[rollback] 使用备份：$BACKUP_DIR" | tee -a "$LOG"
cat "$BACKUP_DIR/MANIFEST" 2>/dev/null | tee -a "$LOG" || true
cat "$BACKUP_DIR/SHA256SUMS" 2>/dev/null | tee -a "$LOG" || true

# 校验备份完整性（与记录校验值一致才回滚）
( cd "$BACKUP_DIR" && shasum -a 256 -c SHA256SUMS )

cp "$BACKUP_DIR/package.json" "$PROFILE_DIR/package.json"
cp "$BACKUP_DIR/cordis.patch.yml" "$PROFILE_DIR/cordis.patch.yml"
[ -f "$BACKUP_DIR/pnpm-lock.yaml" ] && cp "$BACKUP_DIR/pnpm-lock.yaml" "$PROFILE_DIR/pnpm-lock.yaml"
(cd "$PROFILE_DIR" && DSH_HOME="$DSH_ROOT" pnpm install --offline --frozen-lockfile >/dev/null 2>&1 || DSH_HOME="$DSH_ROOT" pnpm install >/dev/null 2>&1 || true)
echo "[rollback] profile 配置已还原（DSH_ROOT=${DSH_ROOT} PROFILE=${PROFILE}）" | tee -a "$LOG"

if [ "$RESTART_MODE" = "profile" ]; then
  DSH_HOME="$DSH_ROOT" DSH_PROFILE="$PROFILE" DSH_PORT="$PORT" node "$ROOT/scripts/dev-profile.mjs" stop || true
  DSH_HOME="$DSH_ROOT" DSH_PROFILE="$PROFILE" DSH_PORT="$PORT" node "$ROOT/scripts/dev-profile.mjs" start
elif [ "$RESTART_MODE" = "launchctl" ]; then
  launchctl kickstart -k "gui/$(id -u)/$LAUNCH_LABEL"
else
  curl -s -X POST --max-time 30 "$WEB_URL/web-restart" -o /dev/null
  sleep 3
fi

for i in $(seq 1 30); do
  if curl -s --max-time 8 "$WEB_URL/" | grep -q .; then
    echo "[rollback] 服务已恢复：$WEB_URL" | tee -a "$LOG"
    exit 0
  fi
  sleep 1
done
echo "[rollback] 服务未恢复，请人工介入（备份：${BACKUP_DIR}）。" | tee -a "$LOG" >&2
exit 1
