# PROJECT_STATE — dsh-obsidian-workbench

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。

```yaml
baseline_commit: 12c31be  # fix(layout-v3): reflow conversation and composer around docked workspace
current_branch: feature/workspace-interaction-v3
current_phase: Interaction Architecture V3 — Gates 2–5 complete
phase_status:
  interaction_v3_gate1_layout: done  # 12c31be; geometry and real-size evidence preserved
  interaction_v3_gate2_ai_request: done  # visible intent + hidden Context Bus envelope
  interaction_v3_gate3_layers: done  # unified z tokens, bounded toolbar/popover, Esc/outside dismissal
  interaction_v3_gate4_motion: done  # 80/120/200/240ms, reduced-motion, status/proposal transitions
  interaction_v3_gate5_visual: done  # 4 viewport sizes × toolbar/more/focus/proposal
last_completed_gate: Interaction V3 Gate 5
last_successful_command: typecheck/lint/build + 115/115 tests + real-browser visual matrix 28/28
last_exit_code: 0
current_blocker: 无
next_action: run final regression/status review, then report Gates 2–5 commits and evidence
# historical release note: production 3080 was intentionally left untouched
wip_patch: none
recovery_audit:
  branch: release/1.0.0-rc.1
  commits: 4019596 为祖先
  dirty_files: 无（tracked 全部 clean）
  untracked: [scripts/dev-gate3-model.mjs, scripts/run-gate3-ab.mjs]  # 保留，勿删
  typecheck: PASS (exit 0)
  lint: PASS (exit 0)
production_profile_untouched: VERIFIED
  # rc.1 演练全程使用 DSH_HOME=~/.dsh-obw-release-canary；演练前后生产
  # ~/.dsh/profiles/web 三件套 SHA-256 逐一比对不变，3080 始终 200。
  # recovery/ 已打包归档至 ~/dsh-release-evidence/（sha256 存档），不入 Git。
```

## Interaction Architecture V3 — Gate 3（2026-08-19）

- 统一层级 token：dock 20、sticky 30、selection 40、popover 50、modal 60、toast 70；移除 AI/More 的 1700/1900 高 z-index 补丁，Composer 未参与竞争。
- Selection Toolbar 以文档正文矩形为边界，按上下空间自动翻转；More 面板在正文边界内，Esc 与外部点击均关闭。
- Proposal 保持在文档 dock，真实 1440×900 验收高度 194/900，约 21.6%，未超过 35%。笔记切换继续由现有 Workspace 卸载清理旧浮层。
- 真实浏览器验收：`scripts/dev-gate3-layers.mjs` Gate 3 几何与层级检查通过；证据 `recovery/interaction-v3/gate3-layers/gate3.json`。

## Interaction Architecture V3 — Gate 4（2026-08-19）

- Motion tokens 固定为 80ms instant、120ms fast、200ms panel、240ms focus，标准 easing `cubic-bezier(.2,.8,.2,1)`。
- 仅为 dock/track、Focus、Selection Toolbar、Proposal、保存/撤销/冲突状态提供轻量位移/透明度过渡；移除 skeleton pulse，避免无关动画与 scale/glow。
- 新增 `.obw-toast` 承载保存/撤销反馈；层级为 toast=70。Focus 使用 240ms，Toolbar/状态使用 120ms，Proposal 使用 200ms。
- `prefers-reduced-motion: reduce` 对 grid/dock/toolbar/status/Proposal 关闭 transition/animation，并关闭平滑滚动。
- 真实浏览器验收：`scripts/dev-gate3-layers.mjs` 12/12 PASS（含 reduced-motion、Focus 240ms）；证据 `recovery/interaction-v3/gate4-motion/gate4.json` 与 5 张截图。
## Interaction Architecture V3 — Gate 5（2026-08-19）

- 真实浏览器矩阵：1280×800、1440×900、1680×950、1920×1080；每个尺寸覆盖 dock/document、Selection Toolbar、More、Focus、Proposal。
- `node scripts/dev-gate5-visual.mjs`：28/28 PASS；检查 viewport/dock/document 无溢出、Toolbar/More 边界、Proposal 35% 高度、motion token。
- 视觉复审：四尺寸 toolbar 截图与 1280 Focus、1440/1920 Proposal 截图均无 composer/document overlap、裁切或异常大面积浮层。
- Gate 5 中发现并修复 1440×900 右 dock 内容宽度溢出：`.obw-doc { max-width: 100%; }`。
- 证据：`recovery/interaction-v3/gate5-visual/gate5.json` 与 16 张截图。
- Gates 2–5 完成；生产 3080 未触碰，使用隔离 3180、`~/.dsh-obsidian-dev` 与 fixture Vault。


## Interaction Architecture V3 — Gate 2（2026-08-19）

- 基线：不重做 Gate 1；沿用 `12c31be` 的 Dock Insets、Conversation/Composer 几何证据与 branch `feature/workspace-interaction-v3`。
- 客户端 AI 操作现在只向 composer 写入自然语言意图，例如“改写选中的 27 个字，使表达更准确、自然。”；不再把 tool name、path、old_text、expected_hash 或技术约束填入输入框。
- Host Context Bus 新增一次性 `AiRequestEnvelope`，通过 session systemPrompt 隐藏传递 operation、vaultId、path、selectionText、startLine、expectedHash、customInstruction 与固定的 `obsidian_propose_edit` 安全约束；第 1 步后消费，agent dispose 时清理。
- Proposal 后端未重写；真实模型仍调用 `obsidian_propose_edit`，创建建议不写盘，接受才写入，拒绝/撤销/expectedHash 冲突保护均保留。
- 证据：`recovery/interaction-v3/gate2-ai-request/gate2.json`、`gate4-real-model.json` 与 6 张截图；真实开发端到端 31/31 PASS。
- 下一步：Gate 3 统一层级 token 与浮层边界/关闭行为。

## rc.1（2026-08-18）：迁移安全修复 + 生产发布演练（未发布生产）

- Health 硬编码 0.1.0 → src/version.ts 运行时读 package.json；test/health-version.test.mjs 契约测试。
- DSH_HOME 隔离：scripts/dsh-paths.sh 单点解析；release/rollback/dev-profile 全改；
  备份含 MANIFEST + 三件套 SHA256SUMS；test/release-isolation.test.mjs 隔离与门禁模式测试。
- 身份门禁双模式：--mode migration（发布前，live 允许 legacy/canonical，拒第三身份，服务可达硬要求）
  / --mode strict（安装后与重启后，全链路必须 scoped）。
- Canary 克隆生产旧形态（DSH_HOME=~/.dsh-obw-release-canary，web-migration-canary，3195）：
  legacy 裸名 tgz 0.1.0 装配 → rc.1 成功迁移（14 项全过）→ 身份不一致包自动回滚（exit 1，复跑一致）
  → 手工回滚（exit 0）→ 干净卸载/安装 → 冷启动×3 全绿。
- 证据：~/dsh-release-evidence/rc1-rehearsal/（日志 + EVIDENCE.sha256）；
  备份 backups/web-profile/20260818-*。
- 教训（生产发布时必看）：profile 需 pnpm-workspace.yaml（autoInstallPeers: false + hoisted），
  否则 pnpm add 解析 @deepseek-ai peer 走公网 404；dsh plugin add reconcile 会丢 link: bundle 条目。

## 执行边界（本轮）

- 分支 feature/notion-ai-editor；开发环境跑在 3180（obsidian-dev）与 3280（gate3-min）；
  不重启/不改生产 3080；不运行发布脚本。
- **开发环境必须使用独立 DSH_HOME（~/.dsh-obsidian-dev）**，不得再写生产 ~/.dsh/settings.yaml；
  只连接 fixtures/vault-editor；**不得连接真实 Vault**。
- 已确认 Provider：opencode-go / DeepSeek V4 Pro（Gate 3A 已证明，不得重新调查 Provider、不复制凭据、
  不读取/输出 credentials 文件）。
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

## Gate 3A（已完成：最小 Profile 无插件模型链）

- 环境：3280 gate3-min（bundles 仅 dsh-base + dsh-web-app，无 Obsidian 插件）、DSH_HOME=~/.dsh-obsidian-dev、
  headless Chrome CDP 9222（--disable-gpu）。
- 结果：8/8 PASS —— 页面就绪（无 API Key 引导阻塞）/会话创建/模型选择器出现/
  显式选中 opencode-go·DeepSeek V4 Pro/输入框写入 1+1=？/发送按钮可用/点击发送/
  真实 assistant 消息出现（1+1=2）。
- 证据：recovery/gate3-evidence/a-min-no-plugin.json + a-min-no-plugin.png。
- 测试脚本（Kim 会话遗留，保留为参考）：scripts/dev-gate3-model.mjs；
  正式自包含运行器：scripts/run-gate3-ab.mjs（A/B 一次跑完，端口检查+起停+证据+对比）。

## Gate 3B（已完成：加载插件后模型链验证）

- 运行器：scripts/run-gate3-ab.mjs（自包含：端口检查→Chrome CDP 9222→按需起 3280/3180→健康检查→
  CDP 真实模型测试→session.history/插件注册/控制台证据→finally 只关本次启动的子进程；ps 被沙箱
  拒绝时安全降级为“身份不明即拒绝复用”；绝不触碰 3080；日志在 recovery/gate3-evidence/）。
- 结果（node scripts/run-gate3-ab.mjs all）：
  - A（3280 gate3-min 无插件）13/13 PASS；B（3180 obsidian-dev 加载插件）16/16 PASS。
  - B 覆盖：HTTP 200/无 API Key 引导/__DSH_BOOT__.entries 含 dsh-obsidian-workbench/工作台 UI 挂载
    （.obw-toggle/.obw-drawer）/host /obsidian-workbench/health ok（pid 42720）/会话创建/显式选中
    opencode-go·DeepSeek V4 Pro/发送/真实 assistant 消息 1+1=2/session.history 含 user/message(seq=7)
    与 assistant/message(seq=25 "1+1=2。")/控制台无 loaded without registering、Failed to load plugins、
    未捕获异常/进程存活；子进程退出 code=0 signal=null。
- 结论（ab-comparison.json）：A/B 均通过，加载 dsh-obsidian-workbench 不影响模型链。
- 调试修正：assistant 文本在 data.message.content（非 data.content）；事件类型为 user/message 与
  assistant/message；DOM 出现答案时尚在流式 chunk，history 检查改为轮询等待 assistant/message 落盘。
- 质量门禁：typecheck 0 / lint 0（26 文件）/ build 0 / npm test 79/79 PASS。
- commit: test(gate3): verify model chain with and without obsidian plugin

## Gate 4（已完成：真实 AI 编辑端到端 27/27 PASS）

- 运行器：scripts/dev-gate4.mjs（自包含：起 3180 + Chrome CDP → 全流程 → 证据 → 关子进程）。
  全程真实模型调用 obsidian_propose_edit（session.history 中 tool 事件 seq=154 起，args 含
  path/old_text/new_text/reason=改写/expected_hash），**未使用 dev-inject 注入设施**。
- 覆盖（27/27）：Vault 连接（vault-editor allowWrite）/会话/打开笔记/编辑模式/磁盘基线/
  textarea 选区/「改写」指令填 composer/发送/指令入 history/模型真实调用 propose_edit/
  Diff 卡（删除行+新增行）/Proposal 创建时磁盘不变/拒绝（UI 消失+磁盘不变）/
  第二次真实调用→新 Proposal/接受后磁盘变化/撤销按钮可用/撤销后恢复/
  第三条 Proposal/外部修改/expectedHash 冲突接受被拒（应用冲突提示）/冲突时磁盘未被覆盖/
  fixture 还原/无未捕获异常与插件加载错误。
- 调试发现（重要）：React 的 textarea onSelect 只响应真实浏览器事件流 —— headless 下仅
  setSelectionRange + dispatchEvent('select') 不触发 onEditorSelect；需 select + mouseup + keyup
  三连击（dev-gate4.mjs 的 SELECT_EVENTS 复用模式）。多轮真实模型交互需按 turn/end 计数 +
  composer 可发送状态同步（waitTurnIdle），否则上一轮流式状态会吞掉点击。
- 质量门禁：typecheck 0 / lint 0（26 文件）/ npm test 79/79 PASS。
- 证据：recovery/gate4-evidence/gate4.json + 01~05 截图。
- commit: test(gate4): real-model AI edit proposal end-to-end

## Gate 5（已完成：真实笔记问答 Sentinel 22/22 PASS）

- 运行器：scripts/dev-gate5.mjs（自包含：起 3180 + Chrome CDP → 三问答 → 证据 → 关子进程）。
- fixture：fixtures/vault-editor/Sentinel测试笔记.md（含唯一字符串 OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291）。
- Q1 询问当前笔记 / Q2 询问当前标题 / Q3 编辑模式选中 Sentinel 行 + AI 菜单“询问”：
  三项均无需先手动点击“加入上下文”；request/header.system（renderPrompt 产物）证明 obsidian 上下文
  与 Sentinel 进入模型请求；模型准确返回 Sentinel；回答含 [vault:vault-editor/Sentinel测试笔记.md:L6-L6]
  格式引用；点击来源卡片（.obw-cite 打开按钮）→ Reader 打开并定位到该笔记。
- **发现并修复真实缺陷**：conversation.chat.turnTail 是 chain slot —— renderSlotChain 的
  entry.select(ownerProps) 结果经框架作为 `matched` prop 注入组件；CitationsTail 此前误读
  props.citations（永远为空）导致来源卡片从不渲染。已改为 props.matched?.citations
  （src/client/ui/CitationsTail.tsx，注释记录原因）。
- 质量门禁：typecheck 0 / lint 0（26 文件）/ npm test 79/79 PASS。
- 证据：recovery/gate5-evidence/gate5.json + 01~04 截图。
- commit: fix(ui): read chain matched prop in CitationsTail + test(gate5): sentinel note/heading/selection Q&A with real model

## Gate 6（已完成：Release Candidate 验收 20/20 PASS）

- 运行器：scripts/dev-gate6.mjs（自包含：质量门禁/打包/身份契约/冷启动×3/干净安装卸载/证据汇总/日志扫描）。
- 结果 20/20：typecheck/lint/build/79 测试 / npm pack（sha256 11286c87…）/ 身份契约本地+live /
  3180 冷启动 ×3（boot entries + client.js 200 + host health + 0 加载错误）/
  rc-verify 干净克隆 + dsh plugin add tgz → 启动全绿 → remove → 无插件 0 错误 /
  Gate 3A/B 对照 + Gate 4 27/27 + Gate 5 22/22 证据复核 / 全日志无加载错误。
- **发现并修复打包缺陷（干净安装必挂）**：
  - cordis.patch.yml insert.name 与 client banner id：裸名 'dsh-obsidian-workbench' →
    npm 包名 '@dsh-external/dsh-obsidian-workbench'（与 dsh-noema 同约定）。
    dsh plugin add 按 scoped 名安装；裸名只靠 link 环境存在，干净安装 loader import 报
    ERR_MODULE_NOT_FOUND（Gate 6 在 rc-verify 实测复现后修复）。
  - src import 'cordis'/'schemastery' → '@deepseek-ai/cordis'/'@deepseek-ai/schemastery'
    （package.json peerDependencies 同步），隔离 Home 干净安装可解析。
  - verify-plugin-identity.mjs 契约修订（PACKAGE_NAME 为准，PLUGIN_ID 降为别名兼容）；
    release-production.sh boot/client URL 期望同步为 scoped 名。
- 文档更新：TEST_REPORT / CHANGELOG / RELEASE_CHECKLIST / README.zh-CN（全部结论来自实际执行）。
- commit: release(rc): Gate 6 acceptance + scoped loader name packaging fix

## Gate 3B—6 状态（全部完成）

- ~~**Gate 3B**~~：完成（A/B 模型链对照，见上）。
- ~~**Gate 4**~~：完成（27/27，见上）。
- ~~**Gate 5**~~：完成（22/22 + CitationsTail matched 修复，见上）。
- ~~**Gate 6**~~：完成（20/20 + scoped loader name 修复，见上）。
- 生产 3080 发布切换：**留给外部终端/Kimi 执行**（release-production.sh；本会话不得重启生产）。
- **Gate 5**：fixtures/vault-editor 创建含 OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291 的笔记；真实模型分别验证
  当前笔记问答/当前标题问答/当前选区问答：无需手动“加入上下文”；session.history 证明笔记内容进入请求；
  模型准确返回 Sentinel；回答显示 vault、相对路径、heading（行号可获得时）；点击来源可打开定位。
  不得仅凭 Context Chip、输入框出现提问或 HTTP 200 判定通过。
  commit: test(gate5): sentinel note/heading/selection Q&A with real model
- **Gate 6**：Release Candidate 验收：typecheck/lint/build/全部单元测试 + Gate 3A/B 对照 + 真实 AI Proposal +
  Diff 接受/拒绝/撤销 + expectedHash 冲突保护 + Sentinel 三问答 + 插件身份一致性检查 + 3180 连续冷启动三次 +
  打包产物安装/卸载测试 + 无 loaded without registering/Failed to load plugins；更新 PROJECT_STATE/TEST_REPORT/
  CHANGELOG/RELEASE_CHECKLIST/README.zh-CN；所有结论来自实际执行，未执行项只能标 NOT RUN/BLOCKED/FAILED。
  commit: release(rc): Gate 6 acceptance evidence
