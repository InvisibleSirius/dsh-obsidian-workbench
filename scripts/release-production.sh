#!/bin/bash
# release-production.sh — dsh-obsidian-workbench 生产发布（固定版本打包产物）。
#
# 步骤：备份 → 基线校验 → 安装固定版本 tgz → 身份检查 → 仅一次重启 → 健康检查
#       → 失败自动回滚并再次启动 → 输出成功/回滚状态。
#
# 环境覆盖（克隆 profile 演练用）：
#   DSH_PROFILE  目标 profile 名（默认 web）
#   WEB_URL      健康检查基址（默认 http://127.0.0.1:3080）
#   RESTART_MODE web-restart（默认，POST /web-restart）| profile（dev-profile.mjs stop/start）
#   DSH_PORT     配合 RESTART_MODE=profile 使用
#   TARBALL      打包产物路径（必填或 argv[1]）
#
# 注意：默认 RESTART_MODE=web-restart 会重启承载当前会话的生产服务——
# 必须由外部终端/Kimi K3 执行，不得从 DeepSeek Web 会话内部运行。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
WEB_URL="${WEB_URL:-http://127.0.0.1:3080}"
RESTART_MODE="${RESTART_MODE:-web-restart}"
PORT="${DSH_PORT:-3180}"
TARBALL="${1:-${TARBALL:-}}"
PROFILE_DIR="$HOME/.dsh/profiles/$PROFILE"
BACKUP_DIR="$ROOT/backups/web-profile/$(date +%Y%m%d-%H%M%S)"
LOG="$PROFILE_DIR-release.log"

if [ -z "$TARBALL" ] || [ ! -f "$TARBALL" ]; then
  echo "usage: $0 <plugin.tgz>  （或 TARBALL=<path> $0）" >&2
  exit 2
fi

log() { echo "[release] $*" | tee -a "$LOG"; }
fail() { echo "[release] FATAL: $*" | tee -a "$LOG" >&2; }

health() {
  local url="$1" want="${2:-}"
  local body code
  body="$(curl -s --max-time 8 -w '\n%{http_code}' "$url" || true)"
  code="$(printf '%s' "$body" | tail -1)"
  body="$(printf '%s' "$body" | sed '$d')"
  if [ -z "$body" ] || [ "$code" != "200" ]; then
    echo "[release] health FAIL url=$url code=${code:-empty}" >>"$LOG"
    return 1
  fi
  # 注意：不能用 '! printf | grep -q'（pipefail 下语义错乱，grep -q 早退触发 SIGPIPE）。
  if [ -n "$want" ]; then
    if ! grep -q "$want" <<< "$body"; then
      echo "[release] health FAIL url=$url marker-missing=$want" >>"$LOG"
      printf '%s' "$body" >"$PROFILE_DIR-release-debug.txt"
      return 1
    fi
  fi
  return 0
}

wait_http() {
  local i
  for i in $(seq 1 30); do
    if health "$WEB_URL/"; then return 0; fi
    sleep 1
  done
  return 1
}

restart_once() {
  if [ "$RESTART_MODE" = "profile" ]; then
    DSH_PROFILE="$PROFILE" DSH_PORT="$PORT" node "$ROOT/scripts/dev-profile.mjs" stop || true
    DSH_PROFILE="$PROFILE" DSH_PORT="$PORT" node "$ROOT/scripts/dev-profile.mjs" start
  else
    curl -s -X POST --max-time 30 "$WEB_URL/web-restart" -o /dev/null
    sleep 3
  fi
}

rollback() {
  local reason="$1"
  fail "回滚触发：$reason"
  if [ -d "$BACKUP_DIR" ]; then
    cp "$BACKUP_DIR/package.json" "$PROFILE_DIR/package.json"
    cp "$BACKUP_DIR/cordis.patch.yml" "$PROFILE_DIR/cordis.patch.yml"
    if [ -f "$BACKUP_DIR/pnpm-lock.yaml" ]; then cp "$BACKUP_DIR/pnpm-lock.yaml" "$PROFILE_DIR/pnpm-lock.yaml"; fi
    (cd "$PROFILE_DIR" && pnpm install --offline --frozen-lockfile >/dev/null 2>&1 || pnpm install >/dev/null 2>&1 || true)
  fi
  restart_once || true
  sleep 2
  if wait_http; then
    echo "[release] 回滚完成：服务已恢复，基线配置已还原。"
  else
    echo "[release] 回滚失败：服务未恢复，请人工介入（备份在 $BACKUP_DIR）。"
    exit 1
  fi
  exit 1
}

# ── 0. 前置检查 ──
if [ ! -d "$PROFILE_DIR" ]; then fail "profile 目录不存在：$PROFILE_DIR"; exit 2; fi
if ! command -v dsh >/dev/null 2>&1; then fail "dsh CLI 不在 PATH"; exit 2; fi
if ! command -v pnpm >/dev/null 2>&1; then fail "pnpm 不在 PATH"; exit 2; fi
if ! health "$WEB_URL/"; then fail "发布前服务不可达：$WEB_URL"; exit 2; fi
log "前置检查通过：$WEB_URL 可达"

# ── 1. 备份 ──
mkdir -p "$BACKUP_DIR"
cp "$PROFILE_DIR/package.json" "$BACKUP_DIR/package.json"
cp "$PROFILE_DIR/cordis.patch.yml" "$BACKUP_DIR/cordis.patch.yml"
[ -f "$PROFILE_DIR/pnpm-lock.yaml" ] && cp "$PROFILE_DIR/pnpm-lock.yaml" "$BACKUP_DIR/pnpm-lock.yaml"
( cd "$BACKUP_DIR" && shasum -a 256 package.json cordis.patch.yml > SHA256SUMS )
log "备份完成：$BACKUP_DIR"
cat "$BACKUP_DIR/SHA256SUMS" | tee -a "$LOG"

# ── 2. 基线校验（发布前身份契约 + 健康） ──
if ! node "$ROOT/scripts/verify-plugin-identity.mjs" --profile "$PROFILE_DIR" --live "$WEB_URL/" >/dev/null 2>&1; then
  fail "发布前身份契约不通过，中止（未做任何修改）。"
  exit 1
fi
log "基线身份契约通过"

# ── 3. 安装固定版本 ──
log "安装：$TARBALL"
dsh plugin --profile "$PROFILE" remove dsh-obsidian-workbench >/dev/null 2>&1 || true
dsh plugin --profile "$PROFILE" remove @dsh-external/dsh-obsidian-workbench >/dev/null 2>&1 || true
if ! dsh plugin --profile "$PROFILE" add "$TARBALL" >>"$LOG" 2>&1; then
  rollback "安装失败（pnpm add 非零退出）"
fi
log "安装完成"

# ── 4. 重启前身份检查 ──
if ! node "$ROOT/scripts/verify-plugin-identity.mjs" --profile "$PROFILE_DIR" >/dev/null 2>&1; then
  rollback "安装后本地身份契约不通过"
fi
log "安装后本地身份契约通过"

# ── 5. 仅一次重启 ──
log "重启（模式=$RESTART_MODE，仅一次）"
restart_once
if ! wait_http; then
  rollback "重启后 $WEB_URL 未恢复"
fi
log "重启后服务可达"

# ── 6-8. 健康检查（插件路由注册可能有启动竞态，带重试） ──
health_until() {
  local url="$1" want="${2:-}" tries="${3:-15}"
  local i
  for i in $(seq 1 "$tries"); do
    if health "$url" "$want"; then return 0; fi
    sleep 1
  done
  return 1
}
if ! health_until "$WEB_URL/" "" 10; then rollback "页面主体异常"; fi
if ! health_until "$WEB_URL/" "@dsh-external/dsh-obsidian-workbench" 10; then rollback "boot entries 缺少 @dsh-external/dsh-obsidian-workbench"; fi
if ! health_until "$WEB_URL/plugins/@dsh-external/dsh-obsidian-workbench/client.js" "__ModuleLoader__" 15; then rollback "client bundle 不可达"; fi
log "Client Bundle 注册确认"
PROFILE_LOG="$HOME/.dsh/$PROFILE.log"
if grep -q "loaded without registering" "$PROFILE_LOG" 2>/dev/null; then rollback "日志含 loaded without registering"; fi
if grep -q "Failed to load plugins" "$PROFILE_LOG" 2>/dev/null; then rollback "日志含 Failed to load plugins"; fi
log "无引导错误"

# ── 9-10. 终态 ──
if node "$ROOT/scripts/verify-plugin-identity.mjs" --profile "$PROFILE_DIR" --live "$WEB_URL/" >>"$LOG" 2>&1; then
  log "发布成功：$TARBALL @ $WEB_URL（身份契约全 PASS）"
  echo "[release] SUCCESS"
  exit 0
else
  rollback "发布后身份契约不通过"
fi
