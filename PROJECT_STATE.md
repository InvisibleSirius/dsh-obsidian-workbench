# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。
> 不得重新开始完整环境审计。

```yaml
baseline_commit: b642e49 (chore: checkpoint Kimi-recovered web baseline)
current_branch: main
current_phase: Gate 4 检索与 Obsidian 语义
last_completed_gate: Gate 3（只读最小纵向切片浏览器冒烟通过）
last_successful_command: node --test --test-timeout=30000 test/*.test.mjs → 42/42 pass exit 0
last_exit_code: 0
current_blocker: 无
next_action: Gate 4：验证/补齐 全文索引、增量、文件监听、headings/tags/frontmatter/wikilink/backlinks/recent/搜索定位（分组测试+commit）
production_profile_untouched: true
```

## 身份契约（Kimi 修复后的唯一基线，不得擅自改动）

- npm 包名 PACKAGE_NAME = `@dsh-external/dsh-obsidian-workbench`
- 插件注册 ID PLUGIN_ID = `dsh-obsidian-workbench`（patch name = client banner = boot entry）
- Host 导出 name = patch insert.id = `obsidian-workbench`
- profile 层接受 npm 名或加载器别名；boot 注册 ID 恒为 PLUGIN_ID。
- 校验：`npm run verify:identity [-- --profile <dir>] [-- --live <url>]`

## 隔离开发 Profile（obsidian-dev）

- 目录：`~/.dsh/profiles/obsidian-dev`；端口 3180；日志 `~/.dsh/obsidian-dev.log`；pid `~/.dsh/obsidian-dev.pid`
- 生命周期：`scripts/dev-profile.sh {start|stop|status|log}`（不碰生产 profile）
- 当前运行中（pid 54760）。改完 lib/ 需 `scripts/dev-profile.sh stop && start` 让 boot rev 更新。

## 生产服务状态（持续保持）

- `local.deepseek-harness-web` @ http://127.0.0.1:3080（pid 80605）— 200 OK 全程未受影响。
- 全程不得重启/停改生产服务；不得从本会话调用 /web-restart 或 launchctl。

## 生产备份

- `backups/web-profile/20260817-005000/`（SHA256SUMS，不入 git）
- package.json sha256: `ee0ae515fe0d669c03c2d074db2cc0e77c506f8642c9bc8bfe1893cbc3f320fd`
- cordis.patch.yml sha256: `cacf273d39b5ccb2235ba826f715f00bcdd634f04a53df88a1427989835068b4`

## 环境要点

- 项目根：`/Users/test/Downloads/DeepSeek Harness Presets/dsh-obsidian-workbench`
- DSH_HOME=`~/.dsh`；node v24.14.0；pnpm 11.22.0；dsh CLI 0.1.0-rc.6
- 构建：`bash scripts/build.sh`；`npm run typecheck`；`node --test --test-timeout=30000 test/*.test.mjs`；`npm run verify:identity`
- fixture Vault：`fixtures/vault/`；已授权于全局 settings.yaml（Kimi 基线：id d64a1a7886349e39，只读）
- 浏览器冒烟：agent-browser（CDP）；截图/产物入 .playwright-cli/（gitignored）
- bash 工具输出不稳定时：命令输出重定向到 /tmp 文件后用 read 工具读取。

## Gate 记录

- Gate 0 ✔：3080 健康；备份+sha256；checkpoint b642e49；typecheck/test/build 全绿。
  - 修复 1：VaultService dispose/ensureIndex 生命周期竞态 → d2214dc。
- Gate 1 ✔：身份契约脚本全 PASS（本地产物+生产 profile+在线 boot+banner+npm pack dry-run）→ 47974e6、7ed7111。
- Gate 2 ✔：obsidian-dev 隔离 profile + 两次冷启动验证 + stop/start 闭环 → 230fdff。
- Gate 3 ✔：浏览器冒烟（dev 3180）：
  - fixture Vault 文件树、点击读取、阅读器（大纲/前进后退/调宽/在 Obsidian 打开按钮）、对话输入与阅读并行、
    加入上下文 chips（37/24000 字符）、服务端 context 条目含 `[vault:fixture/合同法笔记.md:L1-L4]`、
    “询问当前笔记”自动填入输入框；控制台 0 错误。
  - 修复 2：WorkbenchOverlay 挂载时调用 refreshState（此前抽屉永远“尚未配置 Vault”）。
  - 新增 test/context-bus.test.mjs（8 项：take 清空/TTL/上限/多 Vault 同名/注入格式）。
  - 全套测试 42/42 pass。
