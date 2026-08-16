# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。
> 不得重新开始完整环境审计。

```yaml
baseline_commit: b642e49 (chore: checkpoint Kimi-recovered web baseline)
current_branch: main
current_phase: Gate 7 完整发布验收
last_completed_gate: Gate 6（受控写入：默认关/审批/原子写/冲突/备份/oplog 全链路验收）
last_successful_command: node --test --test-timeout=30000 test/*.test.mjs → 54/54 pass（连续两次）exit 0
last_exit_code: 0
current_blocker: 无
next_action: Gate 7：打包产物验收（typecheck/lint/单测/身份/路径逃逸/符号链接/冲突/冷启动x3/停启/刷新/安装/卸载/回归）→ 发布脚本与文档 → commit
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
- 生命周期：`node scripts/dev-profile.mjs {start|stop|status|log}`（detached 启动，进程组独立）
- 改完 lib/ 需重启 dev 让 boot rev 更新；重启后跑 `verify:identity --live 3180`。

## 生产服务状态（持续保持）

- `local.deepseek-harness-web` @ http://127.0.0.1:3080（pid 80605）— 200 OK 全程未受影响。
- 全程不得重启/停改生产服务；不得从本会话调用 /web-restart 或 launchctl。
- 生产服务仍运行旧版已加载插件代码；其 agent loop 与 dev 共享 session 存储，
  dev UI 发送的消息会走旧代码路径（Gate 5 live 验证受此污染）。发布时由外部操作员重启生产即加载新版。
- 生产 live 探针（只读）：obsidian_list_vaults 正常；obsidian_create_note 返回 write_disabled（默认只读 ✓）；
  obsidian_read_note 返回 citation [vault:fixture/合同法笔记.md#合同法笔记:L1-L4] ✓。

## 生产备份

- `backups/web-profile/20260817-005000/`（SHA256SUMS，不入 git）
- package.json sha256: `ee0ae515fe0d669c03c2d074db2cc0e77c506f8642c9bc8bfe1893cbc3f320fd`
- cordis.patch.yml sha256: `cacf273d39b5ccb2235ba826f715f00bcdd634f04a53df88a1427989835068b4`

## 环境要点

- 项目根：`/Users/test/Downloads/DeepSeek Harness Presets/dsh-obsidian-workbench`
- DSH_HOME=`~/.dsh`；node v24.14.0；pnpm 11.22.0；dsh CLI 0.1.0-rc.6
- 构建：`bash scripts/build.sh`；`npm run typecheck`；`node --test --test-timeout=30000 test/*.test.mjs`；`npm run verify:identity`
- fixture Vault：`fixtures/vault/`；已授权于全局 settings.yaml（id d64a1a7886349e39，只读；共享给生产，勿改写开关）
- 浏览器冒烟：agent-browser（CDP）；截图/产物入 .playwright-cli/（gitignored）
- bash 工具不稳时：命令输出重定向到 /tmp 文件后用 read 工具读取；避免在命令中直接使用 CJK 字符；嵌套引号会破坏 eval，JS 写文件后 $(cat file)。

## 上下文注入通道结论（Gate 5 重要）

- form:'notice' 插件消息被折叠为仅摘要 transcript 行，模型看不到正文。
- agent/inbox/inserted + inject 与 agent/pre-step 返回值挂载在本环境 dispatch 链上不可靠（消息进不了决策消息表）。
- 最终采用 systemPrompt section 通道（与 dsh-time-context/dsh-plan-mode 同类）：section text 按 agent.session 渲染
  <obsidian_context>…，agent/pre-step 第 1 步 consumeAtStep 消费队列；system prompt 恒入模型请求。
- live 模型可见性验证被共享会话污染（生产旧代码处理回合）；发布重启后由外部操作员复核。

## Gate 记录

- Gate 0 ✔：3080 健康；备份+sha256；checkpoint b642e49；typecheck/test/build 全绿。修复 dispose 竞态 → d2214dc。
- Gate 1 ✔：身份契约脚本全 PASS → 47974e6、7ed7111。
- Gate 2 ✔：obsidian-dev 隔离 profile + 冷启动验证 → 230fdff。
- Gate 3 ✔：浏览器冒烟全绿；refreshState 修复；context-bus 测试 → 5a10508。
- Gate 4 ✔：FTS 路径/标题/tags 覆盖；rename/删除/增量；fs.watch 集成；Reader 反链；hr 桥接崩溃修复；
  detached dev 生命周期 → 459ed1d、e7b0cb2。
- Gate 5 ✔：比较两篇/选中文本/询问类 live；systemPrompt 注入通道；snapshot form；多 Vault 同名测试 → 9fbdacb。
- Gate 6 ✔：
  - 修复：gateMode 拒绝与冲突结果写入 oplog；append/update 返回 backupPath（此前丢失）。
  - 新增测试：setWriteMode 按 Vault 授权；oplog 记录拒绝；备份内容等于旧文件。
  - 生产 live：默认只读 write_disabled ✓；设置页写入开关显示“写入：关” ✓。
  - 未翻转共享 settings 的写开关（会影响生产可见状态），审批 UI 交互留给发布后复核。
  - watcher 测试加固（双写+12s 宽限，消除 macOS fsevents 偶发丢事件）。
  - 全套测试 54/54 连续两次 pass。
