# PROJECT_STATE — dsh-obsidian-workbench v1.0 RC 推进状态

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。
> 不得重新开始完整环境审计。

```yaml
baseline_commit: b642e49 (chore: checkpoint Kimi-recovered web baseline)
current_branch: main
current_phase: Gate 6 受控写入
last_completed_gate: Gate 5（上下文与引用；注入通道切换为 systemPrompt section）
last_successful_command: node --test --test-timeout=30000 test/*.test.mjs → 51/51 pass exit 0
last_exit_code: 0
current_blocker: 无（注意：live 模型可见性验证受共享会话污染，Gate 7 生产重启后复核）
next_action: Gate 6：受控写入全链路验收（默认关/开关/diff/审批/原子写/冲突/备份/结果记录）→ fixture 实测 → commit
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
- 生产服务仍运行旧版已加载插件代码（进程启动于基线前）；其 agent loop 与 dev 共享 session 存储，
  会把 dev UI 发送的消息在旧代码路径处理（Gate 5 live 验证受此污染）。发布时由外部操作员重启生产即可加载新版。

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

## 上下文注入通道结论（Gate 5 重要）

- form:'notice' 的插件消息会被折叠为仅摘要的 transcript 行，模型看不到正文（实测 11 轮拒绝确认）。
- agent/inbox/inserted + inject 与 agent/pre-step 返回值挂载，在本环境的 slot/dispatch 链上均不可靠（消息进不了决策消息表）。
- 最终采用与 dsh-time-context/dsh-plan-mode 同类的 systemPrompt section 通道：section text 按 agent.session 渲染待注入笔记
  （<obsidian_context>…），agent/pre-step 第 1 步 consumeAtStep 消费队列；模型必然可见（system prompt 恒入请求）。
- 多 Vault 同名：bus/服务层全部按 vaultId+relPath 标识；单测覆盖。

## Gate 记录

- Gate 0 ✔：3080 健康；备份+sha256；checkpoint b642e49；typecheck/test/build 全绿。修复 dispose 竞态 → d2214dc。
- Gate 1 ✔：身份契约脚本全 PASS → 47974e6、7ed7111。
- Gate 2 ✔：obsidian-dev 隔离 profile + 冷启动验证 → 230fdff。
- Gate 3 ✔：浏览器冒烟全绿；refreshState 修复；context-bus 测试 → 5a10508。
- Gate 4 ✔：FTS 路径/标题/tags 覆盖；rename/删除/增量；fs.watch 集成测试；Reader 反链；hr 桥接崩溃修复；
  detached dev 生命周期 → 459ed1d（gate4a）、e7b0cb2。
- Gate 5 ✔（未提交部分随本 commit）：
  - 比较两篇（chips+比较提问草稿）live 验证；选中文本入上下文 chips live 验证；询问当前笔记/标题 live 验证。
  - buildContextEntries 预算/截断/选中文本 单测；多 Vault 同名 readNote/context 单测。
  - 注入通道修复：systemPrompt section + consumeAtStep（见上）；buildMessage 改为 form:'snapshot'。
  - 引用跳转：CitationsTail 打开按钮 + openNoteAt 定位；反链点击已 live 验证跳转。
  - 全套测试 51/51 pass。
