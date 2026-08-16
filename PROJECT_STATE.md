# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。
> 不得重新开始完整环境审计。

```yaml
baseline_commit: b642e49 (chore: checkpoint Kimi-recovered web baseline)
current_branch: main
current_phase: Gate 3 只读最小纵向切片
last_completed_gate: Gate 2（隔离开发 Profile obsidian-dev 冷启动两次全绿）
last_successful_command: scripts/dev-profile.sh status → 200（pid 43745 @ 3180）
last_exit_code: 0
current_blocker: 无
next_action: Gate 3：fixture Vault 配置 → 文件树 → 阅读器 → 对话保留 → 上下文注入 → 来源路径；浏览器冒烟；commit
production_profile_untouched: true
```

## 身份契约（Kimi 修复后的唯一基线，不得擅自改动）

| 位置 | 值 |
|---|---|
| package.json.name（npm 包名 PACKAGE_NAME） | `@dsh-external/dsh-obsidian-workbench` |
| 插件注册 ID（规范 PLUGIN_ID） | `dsh-obsidian-workbench` |
| cordis.patch.yml insert.id（=Host 导出 name） | `obsidian-workbench` |
| cordis.patch.yml insert.name（=PLUGIN_ID） | `dsh-obsidian-workbench` |
| Host 导出 name（lib/index.js） | `obsidian-workbench` |
| Client bundle banner 注册 ID（tsdown PLUGIN_ID） | `dsh-obsidian-workbench` |
| /dsh-client-modules 期待 ID（boot entries） | `dsh-obsidian-workbench` → `/plugins/dsh-obsidian-workbench/client.js` |

profile 层接受 npm 名（PACKAGE_NAME）或加载器别名（PLUGIN_ID）；boot 注册 ID 恒为 PLUGIN_ID。

## 隔离开发 Profile（obsidian-dev）

- 目录：`~/.dsh/profiles/obsidian-dev`（bundles: dsh-base + dsh-web-app + @dsh-external/dsh-obsidian-workbench link）
- 端口 3180，独立日志 `~/.dsh/obsidian-dev.log`，pid 文件 `~/.dsh/obsidian-dev.pid`
- 生命周期：`scripts/dev-profile.sh {start|stop|status|log}`（该脚本不碰生产 profile）
- 冷启动验证：boot entries 39 条（含全部基础 UI 插件与 dsh-obsidian-workbench）；日志 0 个 `loaded without registering`、0 个 `Failed to load plugins`；在线 banner 注册 PLUGIN_ID ✓
- 身份契约对 dev profile + --live 3180 全 PASS（exit 0）

## 生产服务状态（持续保持）

- `local.deepseek-harness-web` @ http://127.0.0.1:3080（pid 80605）— 200 OK 全程未受影响。
- 全程不得重启/停改生产服务；不得从本会话调用 /web-restart 或 launchctl。

## 生产备份

- 目录：`backups/web-profile/20260817-005000/`（含 SHA256SUMS，不入 git）
- package.json sha256: `ee0ae515fe0d669c03c2d074db2cc0e77c506f8642c9bc8bfe1893cbc3f320fd`
- cordis.patch.yml sha256: `cacf273d39b5ccb2235ba826f715f00bcdd634f04a53df88a1427989835068b4`

## 环境要点

- 项目根：`/Users/test/Downloads/DeepSeek Harness Presets/dsh-obsidian-workbench`
- DSH_HOME=`~/.dsh`；node v24.14.0；pnpm 11.22.0；dsh CLI 0.1.0-rc.6
- 构建：`bash scripts/build.sh`；`npm run typecheck`；`node --test --test-timeout=30000 test/*.test.mjs`；`npm run verify:identity`
- fixture Vault：`fixtures/vault/`（开发只用它，不碰真实 Vault）
- .playwright-cli/ 为浏览器冒烟产物，不入 git。

## Gate 记录

- Gate 0 ✔：3080 健康；备份+sha256；checkpoint b642e49；typecheck/test/build 全绿。
  - 修复 1：VaultService dispose/ensureIndex 生命周期竞态（测试挂起）→ d2214dc。
- Gate 1 ✔：scripts/verify-plugin-identity.mjs 全 PASS（本地产物+生产 profile+在线 boot+banner+npm pack dry-run）→ 47974e6、7ed7111。
- Gate 2 ✔：obsidian-dev 隔离 profile 创建（dsh plugin CLI）+ 两次冷启动验证 + stop/start 闭环；scripts/dev-profile.sh。
