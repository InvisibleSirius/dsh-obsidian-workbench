# PROJECT_STATE — dsh-obsidian-workbench

> 会话恢复 / 重试时：先读本文件 → git status → 最近三个 commit，再从 next_action 继续。

```yaml
baseline_commit: 1371a11 (gate7: v1.0.0-rc.0)
current_branch: feature/notion-ai-editor
current_phase: Notion-AI 编辑工作流（Phase 1 Vault 连接 → Phase 2 编辑双模式 → Phase 3 AI 建议 → Phase 4 真实模型验证 → Phase 5 模式面板 → 20 步验收）
last_completed_gate: v1.0.0-rc.0 发布验收（基线）
last_successful_command: git checkout -b feature/notion-ai-editor
last_exit_code: 0
current_blocker: 无
next_action: 实现 host 侧（validateVault/readNoteRaw/saveNote/pick-folder/file-state/oplog 路由 + obsidian_save_note 工具）→ 测试 → 客户端 Reader/Editor 双模式与设置页连接 UX
production_profile_untouched: true
```

## 执行边界（本轮）

- 分支 feature/notion-ai-editor；obsidian-dev@3180 继续；不重启/不改生产 3080；不运行发布脚本。
- 开发用 fixtures/vault 或用户复制的测试 Vault；只有需用户选定真实 Vault 时才暂停一次。
- 复用已完成的索引/路径安全/引用/上下文总线/原子写/备份/冲突检测，不重写。
- case-document-intake skill 已加载：本任务为软件开发，非案件任务且无资料包路径 → prepare_case_bundle 不适用（已评估，跳过）。

## 关键既有资产（复用）

- src/vault/paths.ts：resolveReadPath/resolveWritePath（符号链接防逃逸）、normalizeRelPath
- src/vault/write.ts：gateMode/gateApproval/atomicWrite/backupBefore/sha256/logOp
- src/vault/service.ts：VaultService（tree/readNote/search/rebuild/watcher）、dshHome
- src/vault/context-bus.ts：ContextBus + renderContextForSession（systemPrompt 注入通道）+ consumeAtStep
- src/client/ui/Reader.tsx：安全 mdrender 元素树、TOC、反链、wikilink 跳转
- src/client/ui/SettingsPage.tsx：Vault 授权/激活/移除/写开关/重建索引

## Phase 1+2 设计（已定）

- 手动保存 = 显式用户行为，免审批；但 writeMode==='ask' 且 vault.allowWrite 才允许（只读模式拒绝）。
- AI 修改必须经 obsidian_propose_edit 建议 → UI Diff → 接受（再次 expectedHash 校验）→ 一次撤销。
- 编辑器用受控 textarea（CodeMirror 引入有打包风险，功能版本优先，数据安全不降级）；
  EOL 保留：加载 raw，textarea 用 \n，保存时按原始 eol 还原。
- 外部修改检测：GET file-state（mtime+hash 轻量轮询 4s）；冲突保存拒绝并展示当前内容。
- macOS 目录选择：用户点按钮 → Host 端 osascript choose folder（受控对话框，不后台扫描）。

## 20 步验收（Phase 完成后逐项执行，含真实模型 sentinel 测试）

见用户需求第七节；sentinel 字符串：OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291
（真实模型测试计划：隔离 headless profile 或 dev UI 会话，避免生产旧代码污染；发布重启后复核）。
