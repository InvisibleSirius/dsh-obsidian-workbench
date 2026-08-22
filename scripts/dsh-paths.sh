# dsh-paths.sh — 发布/回滚脚本共用的 DSH_HOME 路径解析。
# 用法：设置 PROFILE 后 source 本文件。
#   DSH_HOME 设置时：全部路径落在 $DSH_HOME 下，绝不读写 ~/.dsh；
#   未设置时：才默认 ~/.dsh（生产行为不变）。
# shellcheck shell=bash
DSH_ROOT="${DSH_HOME:-$HOME/.dsh}"
PROFILE_DIR="$DSH_ROOT/profiles/$PROFILE"
if [ -n "${DSH_PROFILE_LOG:-}" ]; then
  PROFILE_LOG="$DSH_PROFILE_LOG"
elif [ "$PROFILE" = "web" ]; then
  # 生产 LaunchAgent 的固定日志名；不能误判为不存在的 web.log。
  PROFILE_LOG="$DSH_ROOT/dsh-web.log"
else
  PROFILE_LOG="$DSH_ROOT/$PROFILE.log"
fi
RELEASE_LOG="${PROFILE_DIR}-release.log"
