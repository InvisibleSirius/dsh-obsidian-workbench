# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。
> 不得重新开始完整环境审计。

```yaml
baseline_commit: b642e49 (chore: checkpoint Kimi-recovered web baseline)
current_branch: main
current_phase: Gate 5 上下文与引用
last_completed_gate: Gate 4（检索与 Obsidian 语义全组验证+浏览器冒烟）
last_successful_command: node --test --test-timeout=30000 test/*.test.mjs → 46/46 pass exit 0
last_exit_code: 0
current_blocker: 无
next_action: Gate 5：Context chips/当前笔记/heading/选中文本/两篇比较/预算/截断/来源列表/引用跳转；多 Vault 同名歧义测试；commit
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
- 生命周期：`node scripts/dev-profile.mjs {start|stop|status|log}`（detached 启动，进程组独立，不受工具 shell 重置影响；scripts/dev-profile.sh 委托此实现）
- 改完 lib/ 需重启 dev 让 boot rev 更新；重启后跑 `verify:identity --live 3180`。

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
- bash 工具不稳时：命令输出重定向到 /tmp 文件后用 read 工具读取；避免在命令中直接使用 CJK 字符（用 pattern 文件替代）。

## Gate 记录

- Gate 0 ✔：3080 健康；备份+sha256；checkpoint b642e49；typecheck/test/build 全绿。
  - 修复 1：VaultService dispose/ensureIndex 生命周期竞态 → d2214dc。
- Gate 1 ✔：身份契约脚本全 PASS → 47974e6、7ed7111。
- Gate 2 ✔：obsidian-dev 隔离 profile + 冷启动验证 + stop/start 闭环 → 230fdff。
- Gate 3 ✔：浏览器冒烟全绿；WorkbenchOverlay refreshState 修复；context-bus 8 项测试 → 5a10508。
- Gate 4 ✔：
  - FTS 覆盖 路径/标题/tags/frontmatter（正文不变）；rename/删除/增量 单测 → 6/6 pass
  - VaultService.rebuild 新增/修改/删除/重命名 + fs.watch 自动索引 集成测试 → 2/2 pass
  - Reader 反链区块（点击跳转引用源行）；搜索命中打开切片视图
  - 修复 3：slot 桥接遇原生 <hr> 触发 React #137 无限渲染（搜索命中切出 '---' 行时崩溃）→ 映射为 div
  - 修复 4：反链点击误传 heading 导致 "未找到标题" → 改为按引用源行号打开
  - 浏览器验证：搜索（路径/正文命中）、标签、最近、反链链式跳转、watcher 增量（4s 内入索引）与内容回退后 0 命中
  - 修复 5：dev profile 启动改为 detached spawn（scripts/dev-profile.mjs），免遭 shell 进程组清理
