# PROJECT_STATE — dsh-obsidian-workbench

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。

```yaml
baseline_commit: 1371a11 (gate7: v1.0.0-rc.0)
current_branch: feature/notion-ai-editor
current_phase: Phase 3 Client UI（AI 建议前端：选区动作、Diff、接受/拒绝/重生成/撤销）
phase_status:
  phase_1_2: done  # Vault 连接 + Reader/Editor 双模式，commit 49b319b
  phase_3_host: done  # obsidian_propose_edit 工具 + accept/reject/undo 主机流程，commit a9cd274
  phase_3_client: done  # AI 建议前端，commit 23d11f0；Gate 1 修复已提交（见下）
last_completed_gate: Gate 2（完成：dev-only 注入 + 真实 Chrome 浏览器验收 20/20）
last_successful_command: node scripts/dev-cdp.mjs verify-proposal（20/20 PASS）+ npm test（79/79 PASS）
last_exit_code: 0
current_blocker: 无
next_action: Gate 3 — 最小隔离 Profile 模型链 A/B 诊断（A: 不加载插件发 1+1；B: 加载插件重复；进程退出时收集 exit code/signal/日志/OOM 证据）
wip_patch: recovery/notion-ai-editor-wip.patch  # 2026-08-17 恢复会话保存，132 行
recovery_audit:
  branch: feature/notion-ai-editor
  commits: a9cd274 feat(proposals) + 49b319b feat(editor) 已在树上
  dirty_files: [src/client/api.ts, src/client/store.ts, src/client/ui/InputButton.tsx, src/client/ui/Reader.tsx]
  typecheck: PASS (exit 0)
  lint: PASS (exit 0)
production_profile_untouched: PARTIAL
  # 3080 从未被本任务重启/改写；但 obsidian-dev 与生产共享全局 ~/.dsh/settings.yaml，
  # 开发写入会直接改动生产配置文档 —— 不再视为完全隔离，必须改为独立 DSH_HOME。
```

## 执行边界（本轮）

- 分支 feature/notion-ai-editor；开发环境跑在 3180；不重启/不改生产 3080；不运行发布脚本。
- **开发环境必须使用独立 DSH_HOME（~/.dsh-obsidian-dev）**，不得再写生产 ~/.dsh/settings.yaml；
  只连接 fixtures/vault-editor。
- 开发用 fixtures/vault 或用户复制的测试 Vault；只有需用户选定真实 Vault 时才暂停一次。
- 复用已完成的索引/路径安全/引用/上下文总线/原子写/备份/冲突检测/Proposal 主机流程，不重写。
- case-document-intake skill 已加载：本任务为软件开发，非案件任务且无资料包路径 → prepare_case_bundle 不适用（已评估，跳过）。

## Gate 2（已完成：注入设施 + 真实浏览器验收 20/20）

- 新增 src/vault/dev-inject.ts：devInjectionEnabled() 门控 —— 显式开关 DSH_OBSIDIAN_DEV_INJECT=1|true|yes
  即使生产也开；否则仅 NODE_ENV 明确且非 production 时开；NODE_ENV 未设置默认关。
- web.ts 条件注册 POST /obsidian-workbench/dev/proposal-inject（门控关闭返回 404 disabled）与
  GET /obsidian-workbench/dev/status。注入只调 VaultService.createProposal 绝不写盘；写盘仅经
  正常 accept 流程；不进 tools.ts 工具目录（test/dev-inject.test.mjs 有静态断言）。
- test/dev-inject.test.mjs（3 测试，HTTP 层伪注册表 + 真实 VaultService）：
  门控组合 / 注入→列表→拒绝(磁盘不变)→再注入→接受(文件变化)→撤销(恢复)→hash 冲突拒绝接受→
  关闸 404。全部 79/79 PASS。
- 真实浏览器验收（headless Chrome CDP + 受管 Job 3180 实例，session-0b36298f…）：
  20/20 PASS，证据 recovery/browser-evidence/verify-proposal.json + 01~05 截图。
  覆盖：Diff 显示（删除行+新增行）/ 拒绝后磁盘不变 / 接受后同一 Markdown 文件变化 /
  撤销后恢复 / expectedHash 不匹配 → 接受被拒（冲突提示）+ 磁盘不变。
- 浏览器验收发现并修复真实缺陷：Reader showToast 新旧定时器未互斥，旧 toast 的 3s 清空
  定时器会提前吞掉“应用冲突”提示 → 增加 toastTimer ref + clearTimeout。
- 验收设施保留为受控测试设施：scripts/dev-cdp.mjs（dev-only，不进 lib 产物、不随包发布；
  生产未设开关时注入端点 404）。
- 开发服务启动方式：受管后台 Job（bash 系列，DSH_HOME=~/.dsh-obsidian-dev + DSH_OBSIDIAN_DEV_INJECT=1，
  3180）；未使用 nohup/detached。
- commit: feat(dev): gated proposal injection… + fix(ui): toast timer + dev-cdp 浏览器验证脚本

## Gate 1（本轮已完成）

- 未提交改动已保存：recovery/fixture-browser-residue-20260817-130255.patch（浏览器测试污染 fixture 的 4 行 +
  2 个 .dshbak 备份文件均移入 recovery/，fixtures/vault-editor/合同法笔记.md 已还原）。
- 修复：askNote/askHeading/askSelection/比较两篇 统一走 `queuedAskWithContext`（AskWithContextRequest
  单槽原子入队/出库，各一次 emit）；askNote 同操作附整篇笔记上下文，askHeading 附标题覆盖范围
  （heading+startLine+endLine，按滚动/选区定位当前标题，回退第一个标题），不再要求先手动“加入上下文”；
  InputButton 先注入上下文成功后再填提问（question 为空=只加不填）。旧 pendingAsk/pendingContextAdd
  双槽已删除。
- 新增：src/client/ask-command.ts（纯函数命令构造）+ test/ask-context.test.mjs（8 个测试）。
- 验证：typecheck 0 / build 0 / lint 0（25 文件）/ npm test 0（76/76 PASS）。
- commit: fix(context): attach note and heading content to ask actions

## 关键既有资产（复用）

- src/vault/paths.ts：resolveReadPath/resolveWritePath（符号链接防逃逸）、normalizeRelPath
- src/vault/write.ts：gateMode/gateApproval/atomicWrite/backupBefore/sha256/logOp
- src/vault/service.ts：VaultService（tree/readNote/search/rebuild/watcher）、dshHome（DSH_HOME 环境变量）、
  Phase 3 建议主机流程（createProposal/listProposals/acceptProposal/rejectProposal/undoLastAiEdit/undoState）
- src/vault/context-bus.ts：ContextBus + renderContextForSession（systemPrompt 注入通道）+ consumeAtStep
- src/vault/web.ts：/obsidian-workbench/proposals（GET 列表/POST accept/reject）、/undo-ai（GET 状态/POST 撤销）
- src/client/ui/Reader.tsx：安全 mdrender 元素树、TOC、反链、wikilink 跳转、编辑双模式
- src/client/ui/SettingsPage.tsx：Vault 授权/激活/移除/写开关/重建索引
- src/client/store.ts：activeSessionId（InputButton 消费 pendingAsk 时记录；Reader 按它轮询建议）

## Phase 1+2 设计（已定）

- 手动保存 = 显式用户行为，免审批；但 writeMode==='ask' 且 vault.allowWrite 才允许（只读模式拒绝）。
- AI 修改必须经 obsidian_propose_edit 建议 → UI Diff → 接受（再次 expectedHash 校验）→ 一次撤销。
- 编辑器用受控 textarea（CodeMirror 引入有打包风险，功能版本优先，数据安全不降级）；
  EOL 保留：加载 raw，textarea 用 \n，保存时按原始 eol 还原。
- 外部修改检测：GET file-state（mtime+hash 轻量轮询 4s）；冲突保存拒绝并展示当前内容。

## Phase 3 Client UI 设计（本会话）

- 轮询：Reader 按 activeSessionId + openNote.vaultId + openNote.relPath 轮询 GET /proposals（2s）；
  新建议渲染为 Diff 卡（原文/新文本/原因/时间）。
- 编辑模式选区：textarea onSelect 追踪 selStart/selEnd；选中文字后显示 AI 操作菜单
  （询问、改写、精简、扩写、学术化、解释、提取要点、补充论证、检查逻辑、自定义指令）。
- 操作只填充明确指令（改写/精简/…）进 pendingAsk → InputButton 写入输入框并触发模型调用
  obsidian_propose_edit；**客户端绝不直接写文件**（写盘只发生在 Host accept 路径）。
- 接受：Host 再次校验 expectedHash（冲突 → 拒绝并展示）；成功后轮询 file-state 刷新 + 撤销按钮可用。
- 撤销：POST /undo-ai（一次）；undo 状态由 GET /undo-ai 轮询得知。
- 外部修改：接受冲突或保存冲突一律拒绝静默覆盖，UI 明示。
- 测试：test/proposals.test.mjs 已覆盖 Host 流程；补充 session/vault/path 对应关系断言。

## 20 步验收（Phase 完成后逐项执行，含真实模型 sentinel 测试）

- 隔离环境 3180（DSH_HOME=~/.dsh-obsidian-dev）+ fixtures/vault-editor：
  连接 → 打开 → 手动编辑保存 → 外部修改检测 → 冲突拒绝 → 选中文字 → AI 改写 →
  模型创建 Proposal → Diff 显示 → 拒绝后磁盘不变 → 再次生成 → 接受后磁盘变化 →
  撤销后恢复 → 停止/冷启动 → 配置保留。
- sentinel 字符串：OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291
  （真实模型测试计划：隔离 headless profile 或 dev UI 会话，避免生产旧代码污染；发布重启后复核）。
