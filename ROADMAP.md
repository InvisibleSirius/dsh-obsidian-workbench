# ROADMAP — dsh-obsidian-workbench

v1.2.0-alpha.1 已完成：

- 右侧文档栏常驻收起柄
- Harness Notion 式 AI HUD（拖动/最小化/快捷提问/历史/自动上下文/流式回答）
- Obsidian 桌面伴侣 HUD（活动笔记/选区识别、复制、冲突安全替换、插入光标）
- 本机 token 桥接、Vault 二次授权、两阶段 composer 提交与冷会话证据

下一批 Notion 式交互候选（尚未承诺）：

- 选区旁的紧凑 inline bubble（Ask AI / 改写 / 变短 / 翻译），再按需展开完整 HUD
- 回答→笔记的逐块 diff 审阅，而不是直接替换；支持接受单块、全部接受、撤销
- Slash command 与模板动作（`/summary`、`/outline`、`/tasks`、法律/论文专用模板）
- 笔记 ↔ 会话反向链接、会话摘要回填与来源 hover preview
- 块级引用、块拖拽与多笔记比较 board（保持 Markdown 源文件可追踪）

v1.0 明确推迟到 v1.1 之后的内容（不阻塞 1.0.0-rc.0）：

- 法律案件 Matter 管理系统
- Evidence Matrix
- Authority Table
- OCR 与 PDF 双页码映射
- 向量数据库 / 向量搜索（当前为 SQLite FTS5 全文检索）
- 云端同步
- 多人协作
- 重写 Harness 核心（本插件只用 additive/list slot：shell.overlay、conversation.input.*、conversation.chat.turnTail、settings.section、sidebar.footer.action）
- 与 Obsidian 工作台无关的 UI 美化

v1.1 候选方向（未承诺）：

- 向量检索（本地嵌入，无外部向量 API）
- 多 Vault 同时启用（内部标识已按 vaultId+relPath 设计，无文件名歧义）
- 审批 UI 全流程浏览器演练与写入结果可视化（oplog 面板）
- 引用卡片在消息内联渲染（当前为 turnTail 来源卡片 + 打开按钮，取决于 Slot 版本）
- 附件预览扩展（PDF 第一页缩略图等，需 OCR 之外的安全渲染路径）
