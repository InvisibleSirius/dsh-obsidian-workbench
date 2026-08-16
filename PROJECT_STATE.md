# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。

```yaml
baseline_commit: b642e49 (chore: checkpoint Kimi-recovered web baseline)
current_branch: main
current_phase: v1.0.0-rc.0 完成（Gate 0-7 全部通过；生产切换门禁待外部操作员）
last_completed_gate: Gate 7（完整发布验收，打包产物+发布/回滚脚本演练全通过）
last_successful_command: release/rollback 演练 exit 0（obsidian-verify 克隆 profile）
last_exit_code: 0
current_blocker: 生产切换需外部终端/Kimi K3 执行（重启会中断本会话工具链）
next_action: 由外部操作员按 RELEASE_CHECKLIST.md 执行 scripts/release-production.sh（TARBALL=…1.0.0-rc.0.tgz）
production_profile_untouched: true
```

## 身份契约（不得擅自改动）

- npm 包名 PACKAGE_NAME = `@dsh-external/dsh-obsidian-workbench`（版本 1.0.0-rc.0）
- 插件注册 ID PLUGIN_ID = `dsh-obsidian-workbench`（patch name = client banner = boot entry）
- Host 导出 name = patch insert.id = `obsidian-workbench`
- 校验：`npm run verify:identity [-- --profile <dir>] [-- --live <url>]`

## Profile 现状

- 生产 web @ 3080：运行中（旧版已加载代码），全程未重启/未修改；发布切换待外部操作员。
- obsidian-dev @ 3180：运行中（link 安装，开发用）。
- obsidian-verify @ 3190：已停止（tgz 打包产物安装/卸载/发布演练均已完成）。

## 发布物料（本次产出）

- 打包产物：dsh-external-dsh-obsidian-workbench-1.0.0-rc.0.tgz（项目根，144.1 kB）
- scripts/release-production.sh（备份→基线校验→安装固定版本→身份检查→仅一次重启→健康检查→失败自动回滚）
- scripts/rollback-production.sh（SHA256 校验→还原→重启→恢复）
- scripts/verify-plugin-identity.mjs / scripts/dev-profile.mjs / scripts/lint.mjs
- RELEASE_CHECKLIST.md / TEST_REPORT.md / CHANGELOG.md / SECURITY.md / ROADMAP.md / README.zh-CN.md
- 测试 54/54；typecheck 0；lint 0；打包副本上测试 54/54

## 生产备份

- `backups/web-profile/20260817-005000/`（Gate 0 基线，SHA256SUMS）
- 发布/回滚脚本每次运行都会生成新备份目录（不入 git）

## Gate 记录（摘要）

- Gate 0 ✔：基线冻结 + 备份 + checkpoint；修复 dispose 竞态。
- Gate 1 ✔：身份契约脚本全 PASS（含生产只读在线比对）。
- Gate 2 ✔：obsidian-dev 隔离 profile；冷启动验证。
- Gate 3 ✔：只读纵向切片浏览器冒烟；refreshState 修复；context-bus 测试。
- Gate 4 ✔：FTS 覆盖路径/标题/tags；增量/监听/重命名；Reader 反链；hr 桥接崩溃修复。
- Gate 5 ✔：比较两篇/选中文本/询问类；systemPrompt section 注入通道（notice 折叠不可见，实测）；
  多 Vault 同名按 vaultId+relPath。
- Gate 6 ✔：受控写入全链路（默认关/审批/原子写/冲突/备份/oplog）；生产 live 默认只读探针。
- Gate 7 ✔：打包产物安装/卸载/冷启动×3/浏览器冒烟/发布脚本成功+失败回滚/回滚脚本，全部在克隆 profile 演练通过；
  生产 3080 全程 200 未受影响。

## 遗留复核项（发布重启后）

1. live 模型可见性：新会话加入笔记上下文 → 模型回答能引用笔记内容（RELEASE_CHECKLIST）。
2. 审批 UI approve/reject 全流程（fixture Vault）。
3. /web-restart、/vision-qwen-config 等既有插件端点回归。
