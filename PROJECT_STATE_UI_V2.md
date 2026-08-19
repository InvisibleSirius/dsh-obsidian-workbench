# PROJECT_STATE_UI_V2.md

Document Workspace V2 重构 —— 阶段进度与门禁状态。

```yaml
base_commit: 777f155
branch: feature/document-workspace-v2
current_gate: final-regression
last_completed_gate: gate5-qna-visual
last_test_command: CI=true npm_config_cache=/tmp/dsh-obw-npm-cache node --test --test-timeout=30000 test/*.test.mjs
last_exit_code: 0
latest_screenshot: recovery/gate5-evidence/04-cite-open.png
known_visual_defects:
  - 分屏源码→预览同步为等比例滚动而非精确行映射（可接受的近似）
  - 窄 Docked 下文档栏标题省略号截断（tooltip 有完整路径）
  - bundle: ~1.94 MB min（CodeMirror + remark 生态）
gate4_acceptance: 31/31
gate4_evidence: recovery/gate4-evidence/gate4.json
gate4_screenshots: recovery/gate4-evidence/{00-selection-toolbar-more,01-proposal-diff,02-after-reject,03-after-accept,04-after-undo,05-conflict}.png
gate5_visual_acceptance: 11/11
gate5_visual_evidence: recovery/ui-v2/gate5-visual/visual.json
gate5_qna_acceptance: 24/24
gate5_qna_evidence: recovery/gate5-evidence/gate5.json
gate5_qna_screenshots: recovery/gate5-evidence/{01-q1-note,02-q2-heading,03-q3-selection,04-cite-open}.png
next_action: "完成最终回归、构建 1.1.0-alpha.1（不发布）并提交"
production_3080_untouched: true
real_vault_connected: false
```

## 目标

在不动生产 3080、不连真实 Vault、不破坏 rc.1 发布/回滚能力的前提下，把
`dsh-obsidian-workbench` 重构为 Document Workspace V2：

- 高保真 Obsidian Markdown 阅读（CommonMark + GFM + Obsidian wikilink/callout/embed/frontmatter）
- Notion 风格文档画布（Docked / Focus、可调宽度、顶部文档栏、正文画布、Outline/反链/属性辅助栏）
- CodeMirror Markdown 编辑（语法高亮、搜索替换、分屏预览）
- 阅读/编辑/分屏三模式
- 浮动 AI 选区工具栏 + 紧凑 Proposal 审查面板

## 隔离环境

```text
DSH_HOME=$HOME/.dsh-obsidian-dev
Profile=obsidian-dev
Port=3180
Vault=fixtures/vault-editor
```

浏览器：headless Chrome CDP 9222（脚本 scripts/v2-shot.mjs / v2-baseline.mjs）。

## 门禁状态

| Gate | 内容 | 状态 |
| ---- | ---- | ---- |
| 0    | 冻结基线 777f155、分支、审计、基线截图 | 完成 |
| 1    | Markdown 渲染器（AST + GFM + Obsidian + Frontmatter + Gallery） | 完成 |
| 2    | Document Workspace 视觉重构（画布/顶部栏/Outline） | 完成 |
| 3    | CodeMirror 编辑器 + 分屏预览 | 完成 |
| 4    | AI 笔记内交互（浮动工具栏 + Proposal 审查） | 完成（31/31） |
| 5    | 完整视觉与功能验收 | 完成（视觉 11/11；问答 24/24） |
| 终    | 全量回归 + 文档 + 1.1.0-alpha.1 构建（不发布） | 进行中 |

## 纪律

- 生产 3080 永不触碰；真实 Vault 永不连接。
- Markdown 文件是唯一事实来源，禁止不可逆私有文档格式。
- 每 Gate 完成：测试 + 截图 + 更新本文件 + 提交后自动进入下一 Gate。
- 阶段仅依赖外链/渲染 AST，不引入数据库或 CRDT。
