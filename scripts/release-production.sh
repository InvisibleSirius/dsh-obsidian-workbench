#!/bin/bash
# release-production.sh — dsh-obsidian-workbench 生产发布（固定版本打包产物）。
#
# 步骤：备份 → migration-aware preflight → 安装固定版本 tgz → strict 本地身份检查
#       → 仅一次重启 → 健康检查 + strict 在线身份检查
#       → 失败自动回滚并再次启动 → 输出成功/回滚状态。
#
# 环境覆盖（克隆 profile 演练用）：
#   DSH_PROFILE  目标 profile 名（默认 web）
#   DSH_HOME     隔离 Home（默认 $HOME/.dsh；设置后绝不读写 ~/.dsh）
#   WEB_URL      健康检查基址（默认 http://127.0.0.1:3080）
#   RESTART_MODE launchctl（默认，生产 LaunchAgent）| web-restart（兼容）| profile（dev-profile.mjs stop/start）
#   DSH_LAUNCH_LABEL 生产 LaunchAgent 标签（默认 local.deepseek-harness-web）
#   DSH_PORT     配合 RESTART_MODE=profile 使用
#   TARBALL      打包产物路径（必填或 argv[1]）
#
# 注意：默认 RESTART_MODE=launchctl 会重启承载当前会话的生产服务——
# 必须由外部终端/Kimi K3 执行，不得从 DeepSeek Web 会话内部运行。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
WEB_URL="${WEB_URL:-http://127.0.0.1:3080}"
RESTART_MODE="${RESTART_MODE:-launchctl}"
LAUNCH_LABEL="${DSH_LAUNCH_LABEL:-local.deepseek-harness-web}"
PORT="${DSH_PORT:-3180}"
TARBALL="${1:-${TARBALL:-}}"
# DSH_HOME 隔离：DSH_ROOT / PROFILE_DIR / PROFILE_LOG / RELEASE_LOG
source "$ROOT/scripts/dsh-paths.sh"
LOG="$RELEASE_LOG"
BACKUP_DIR="$ROOT/backups/web-profile/$(date +%Y%m%d-%H%M%S)"

if [ -z "$TARBALL" ] || [ ! -f "$TARBALL" ]; then
  echo "usage: $0 <plugin.tgz>  （或 TARBALL=<path> $0）" >&2
  exit 2
fi

# dsh plugin add 最终会从 profile 目录调用 pnpm。若保留调用方传入的裸相对路径，
# pnpm 会把 `plugin.tgz` 误判为 registry 包名；在任何备份或安装动作前固定为绝对路径。
TARBALL_DIR="$(cd "$(dirname "$TARBALL")" && pwd -P)"
TARBALL="$TARBALL_DIR/$(basename "$TARBALL")"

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
      printf '%s' "$body" >"${PROFILE_DIR}-release-debug.txt"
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
    DSH_HOME="$DSH_ROOT" DSH_PROFILE="$PROFILE" DSH_PORT="$PORT" node "$ROOT/scripts/dev-profile.mjs" stop || true
    DSH_HOME="$DSH_ROOT" DSH_PROFILE="$PROFILE" DSH_PORT="$PORT" node "$ROOT/scripts/dev-profile.mjs" start
  elif [ "$RESTART_MODE" = "launchctl" ]; then
    launchctl kickstart -k "gui/$(id -u)/$LAUNCH_LABEL"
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
    (cd "$PROFILE_DIR" && DSH_HOME="$DSH_ROOT" pnpm install --offline --frozen-lockfile >/dev/null 2>&1 || DSH_HOME="$DSH_ROOT" pnpm install >/dev/null 2>&1 || true)
    echo "[release] 回滚：package.json / cordis.patch.yml / pnpm-lock.yaml 已从 $BACKUP_DIR 恢复" >>"$LOG"
  else
    echo "[release] 回滚：备份目录 $BACKUP_DIR 不存在，仅重启" >>"$LOG"
  fi
  restart_once || true
  sleep 2
  if wait_http; then
    echo "[release] 回滚完成：服务已恢复，基线配置已还原。原因：$reason" | tee -a "$LOG"
  else
    echo "[release] 回滚失败：服务未恢复，请人工介入（备份在 ${BACKUP_DIR}）。原因：$reason" | tee -a "$LOG"
    exit 1
  fi
  exit 1
}

# ── 0. 前置检查 ──
if [ ! -d "$PROFILE_DIR" ]; then fail "profile 目录不存在：$PROFILE_DIR"; exit 2; fi
if ! command -v dsh >/dev/null 2>&1; then fail "dsh CLI 不在 PATH"; exit 2; fi
if ! command -v pnpm >/dev/null 2>&1; then fail "pnpm 不在 PATH"; exit 2; fi
if ! health "$WEB_URL/"; then fail "发布前服务不可达：$WEB_URL"; exit 2; fi
log "前置检查通过：${WEB_URL} 可达（DSH_ROOT=${DSH_ROOT} PROFILE=${PROFILE}）"

# ── 1. 备份（MANIFEST 记录 DSH_ROOT/Profile；SHA256SUMS 覆盖全部恢复单元） ──
mkdir -p "$BACKUP_DIR"
cp "$PROFILE_DIR/package.json" "$BACKUP_DIR/package.json"
cp "$PROFILE_DIR/cordis.patch.yml" "$BACKUP_DIR/cordis.patch.yml"
[ -f "$PROFILE_DIR/pnpm-lock.yaml" ] && cp "$PROFILE_DIR/pnpm-lock.yaml" "$BACKUP_DIR/pnpm-lock.yaml"
{
  echo "dsh_root=$DSH_ROOT"
  echo "profile=$PROFILE"
  echo "created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "tarball=$TARBALL"
} > "$BACKUP_DIR/MANIFEST"
( cd "$BACKUP_DIR" && shasum -a 256 package.json cordis.patch.yml > SHA256SUMS
  [ -f pnpm-lock.yaml ] && shasum -a 256 pnpm-lock.yaml >> SHA256SUMS )
( cd "$BACKUP_DIR" && shasum -a 256 -c SHA256SUMS >/dev/null )
log "备份完成：$BACKUP_DIR"
cat "$BACKUP_DIR/MANIFEST" "$BACKUP_DIR/SHA256SUMS" | tee -a "$LOG"

# ── 2. 发布前 preflight（migration-aware：live 允许 legacy 或 canonical，拒绝第三身份） ──
if ! node "$ROOT/scripts/verify-plugin-identity.mjs" --mode migration --profile "$PROFILE_DIR" --live "$WEB_URL/" >>"$LOG" 2>&1; then
  fail "发布前 migration preflight 不通过，中止（未做任何修改）。"
  exit 1
fi
log "migration preflight 通过"

# ── 3. 安装固定版本 ──
log "安装：$TARBALL"
DSH_HOME="$DSH_ROOT" dsh plugin --profile "$PROFILE" remove dsh-obsidian-workbench >/dev/null 2>&1 || true
DSH_HOME="$DSH_ROOT" dsh plugin --profile "$PROFILE" remove @dsh-external/dsh-obsidian-workbench >/dev/null 2>&1 || true
if ! DSH_HOME="$DSH_ROOT" dsh plugin --profile "$PROFILE" add "$TARBALL" >>"$LOG" 2>&1; then
  rollback "安装失败（pnpm add 非零退出）"
fi
log "安装完成"

# ── 4. 重启前身份检查（strict local：不接受 legacy） ──
if ! node "$ROOT/scripts/verify-plugin-identity.mjs" --mode strict --profile "$PROFILE_DIR" >>"$LOG" 2>&1; then
  rollback "安装后本地 strict 身份契约不通过"
fi
log "安装后本地 strict 身份契约通过"

# ── 5. 仅一次重启 ──
PROFILE_LOG_OFFSET=0
if [ -f "$PROFILE_LOG" ]; then
  PROFILE_LOG_OFFSET="$(wc -c < "$PROFILE_LOG" | tr -d ' ')"
fi
log "重启（模式=${RESTART_MODE}，仅一次）"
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
if [ ! -f "$PROFILE_LOG" ]; then rollback "启动日志不存在：$PROFILE_LOG"; fi
PROFILE_LOG_SIZE="$(wc -c < "$PROFILE_LOG" | tr -d ' ')"
if [ "$PROFILE_LOG_SIZE" -lt "$PROFILE_LOG_OFFSET" ]; then
  PROFILE_LOG_START=1
else
  PROFILE_LOG_START=$((PROFILE_LOG_OFFSET + 1))
fi
PROFILE_LOG_FRESH="$(tail -c +"$PROFILE_LOG_START" "$PROFILE_LOG")"
if grep -Fq "loaded without registering" <<< "$PROFILE_LOG_FRESH"; then rollback "新启动日志含 loaded without registering"; fi
if grep -Fq "Failed to load plugins" <<< "$PROFILE_LOG_FRESH"; then rollback "新启动日志含 Failed to load plugins"; fi
if grep -Fq "ERR_MODULE_NOT_FOUND" <<< "$PROFILE_LOG_FRESH"; then rollback "新启动日志含 ERR_MODULE_NOT_FOUND"; fi
if grep -Fq "EADDRINUSE" <<< "$PROFILE_LOG_FRESH"; then rollback "新启动日志含 EADDRINUSE"; fi
log "无引导错误"

# ── 9-10. 终态（strict live：Boot Entry / Client URL 全部 scoped，不接受 legacy） ──
if node "$ROOT/scripts/verify-plugin-identity.mjs" --mode strict --profile "$PROFILE_DIR" --live "$WEB_URL/" >>"$LOG" 2>&1; then
  log "发布成功：$TARBALL @ ${WEB_URL}（strict 身份契约全 PASS）"
  echo "[release] SUCCESS"
  exit 0
else
  rollback "发布后 strict 在线身份契约不通过"
fi
