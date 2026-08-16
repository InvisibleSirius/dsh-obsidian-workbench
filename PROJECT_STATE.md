# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。
> 不得重新开始完整环境审计。

```yaml
baseline_commit: 1f140dc (Kimi 恢复后基线，tsdown.config.ts 修复尚未提交时的工作区状态)
current_branch: main
current_phase: Gate 0 收尾 → Gate 1 插件身份契约
last_completed_gate: 无（Gate 0 进行中）
last_successful_command: 生产 profile 备份 + SHA256 校验完成
last_exit_code: 0
current_blocker: 无
next_action: 提交 checkpoint → 运行现有 build/typecheck/test → 写 Gate 0 完成记录 → 进入 Gate 1 身份契约脚本
production_profile_untouched: true
```

## 身份契约（Kimi 修复后的唯一基线，不得擅自改动）

| 位置 | 值 |
|---|---|
| package.json.name（npm 包名） | `@dsh-external/dsh-obsidian-workbench` |
| 插件注册 ID（规范 PLUGIN_ID） | `dsh-obsidian-workbench` |
| cordis.patch.yml insert.id | `obsidian-workbench` |
| cordis.patch.yml insert.name | `dsh-obsidian-workbench` |
| Host 导出 name（lib/index.js） | `obsidian-workbench` |
| Client bundle banner 注册 ID（tsdown.config.ts PLUGIN_ID） | `dsh-obsidian-workbench` |
| 生产 profile bundles 条目 | `dsh-obsidian-workbench` |
| 生产 profile dependencies | `dsh-obsidian-workbench` (link) + `@dsh-external/dsh-obsidian-workbench` (link，重复条目，待发布脚本清理，开发期间不碰生产) |
| /dsh-client-modules 期待 ID（boot entries） | `dsh-obsidian-workbench` → `/plugins/dsh-obsidian-workbench/client.js` |

## 生产服务状态（持续保持）

- `local.deepseek-harness-web` @ http://127.0.0.1:3080 — 200 OK，boot entries 含 dsh-obsidian-workbench。
- 日志无 `loaded without registering`、无 `Failed to load plugins`。
- 全程不得重启/停改生产服务；不得从本会话调用 /web-restart 或 launchctl。

## 生产备份

- 目录：`backups/web-profile/20260817-005000/`（含 SHA256SUMS，不入 git）
- package.json sha256: `ee0ae515fe0d669c03c2d074db2cc0e77c506f8642c9bc8bfe1893cbc3f320fd`
- cordis.patch.yml sha256: `cacf273d39b5ccb2235ba826f715f00bcdd634f04a53df88a1427989835068b4`

## 环境要点

- 项目根：`/Users/test/Downloads/DeepSeek Harness Presets/dsh-obsidian-workbench`
- 生产 profile：`~/.dsh/profiles/web`；DSH_HOME=`~/.dsh`；node v24.14.0；pnpm 11.22.0
- 构建：`bash scripts/build.sh`（从全局 @deepseek-ai/dsh 安装链接依赖）；`npm run typecheck`；`npm test`（node --test test/*.test.mjs）
- fixture Vault：`fixtures/vault/`（开发只用它，不碰真实 Vault）
- `.playwright-cli/` 为上一次会话的浏览器冒烟产物，不入 git。

## 规则提醒

- 修改不超过 3 个文件立即 typecheck/build/test。
- 每完成一个 Gate：更新本文件 + 测试 + commit + 自动进入下一 Gate。
- 测试未执行只写 NOT RUN，不得写 PASS。
