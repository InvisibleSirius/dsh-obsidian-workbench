# CHANGELOG — dsh-obsidian-workbench

## 0.1.0（2026-08-16）第一阶段纵向切片

### 新增

- 插件骨架：host（ESM）+ client（tsdown 打包为 ModuleLoader 模块）+ cordis.patch.yml bundle 装配
- 设置命名空间 obsidian-workbench：多 Vault 授权/激活/写开关/字符预算/排除规则，持久化于 settings.yaml
- 左侧导航抽屉（shell.overlay）：文件树、全文搜索（CJK 逐字 FTS5）、标签、最近打开、Vault 切换
- 右侧阅读器抽屉：安全 Markdown 渲染（元素树，无 HTML 注入）、标题目录、wikilink 内部跳转、图片附件白名单显示、前进/后退、宽度拖拽、复制定位、在 Obsidian 打开
- 对话联动：加入上下文 chips（字符预算/截断标记/移除/清空）、询问当前笔记/当前标题/选中文本（写入输入框草稿，不自动发送）、下一条消息自动注入（agent/inbox/inserted）
- 引用与来源卡片：vault 引用格式 + turnTail 来源卡片点击定位
- 模型工具 14 个：obsidian_list_vaults / list_files / read_note / search / get_outline / get_backlinks / get_tags / get_note_metadata / get_context / open_note / index_status / create_note / append_note / update_note
- 受控写入：默认关闭；审批（fail-closed）、diff 预览、原子写、备份、冲突检测、操作日志
- 路径安全：../ 栈式拒绝、绝对路径/盘符/NUL 拒绝、读写双路径符号链接逃逸防护、NFC/NFD 规范化、二进制/超大拒绝、排除规则
- 索引：node:sqlite FTS5 + 线性兜底、增量同步、删除/修改、最近打开、索引状态、重建
- 测试：34 项 node:test 单元与安全测试；typecheck 0 错误
- 文档：IMPLEMENTATION_PLAN / README.zh-CN / ARCHITECTURE / SECURITY / TEST_REPORT

### 修复（本版本开发期）

- markdown 标签正则捕获组索引错误（导致含行内标签的笔记索引失败）
- FTS 命中片段定位按 CJK 首字锚定
- macOS /var→/private/var 系统符号链接导致的误报 symlink_escape（root 一并 realpath）
- SQLite 反链行映射（src→path）与删除后悬挂引用过滤
- 写入门次序：默认只读时不读文件（不暴露存在性），审批后再做冲突检测
- 全部写入路径拒绝符号链接目录（含指向内部），防 TOCTOU

## 计划（后续阶段）

- 0.2：检索精修（token 预算可视化、相关度排序）、引用跳转增强
- 0.3：frontmatter/tags/wikilinks/backlinks 语义面板、最近笔记、监听强化
- 0.4：写入全量（审批 UI 预览、备份策略、删除确认、diff 展示）
- 0.5+：Legal Matter Workspace / Authority Table / Evidence Matrix / Academic Research Workspace / OCR-PDF Anchor
