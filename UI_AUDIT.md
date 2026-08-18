# UI_AUDIT.md — Document Workspace V2 改造前现状审计

时间：实测基线（branch feature/document-workspace-v2, base 777f155）
环境：DSH_HOME=~/.dsh-obsidian-dev，Profile=obsidian-dev，Port=3180，Vault=fixtures/vault-editor
依据：源码（Reader/Workbench/mdrender/store/api/index）+ 浏览器实测截图（recovery/ui-v2/baseline/*）

## 一、Markdown 解析缺陷（src/shared/mdrender.ts）

1. **逐行渲染**：每一行都变成独立 `<p>`，连续多行段落被拆碎；空行/软换行语义错误。
2. **无嵌套列表**：列表仅扁平归并，多级嵌套、混合列表（含代码块/嵌套引用）全部丢层级。
3. **无任务列表**：`- [ ]` / `- [x]` 只是普通 li。
4. **无脚注**：`[^1]` 与脚注定义完全不处理。
5. **无自动链接**：`<https://...>` 不识别。
6. **无转义/实体**：`\. ` `\*` 保留原样；HTML 实体如 `&amp;` 不还原。
7. **强调不组合**：`**粗斜体*xx**`、粗体内含链接/代码等组合场景无法正确嵌套。
8. **表格弱**：仅识别整行 `|`，无对齐解析、单元格内行内格式不完整、无横向溢出滚动。
9. **引用块弱**：`>` 仅单行、无多段/嵌套；Callout 完全不支持。
10. **代码块**：无语言标签展示、无复制按钮、无行内高亮。
11. **标题**：无锚点 id 持久化、Outline 仅靠序号对齐。
12. **超长行/长链接/中文标点**：仅依赖 overflow-wrap，排版不优雅。

## 二、Obsidian 语法缺陷

1. **wikilink**：`[[笔记#标题]]` `[[笔记|别名]]` 基本可用，但 `[[#当前笔记标题]]`、`[[笔记#^block-id]]`、embed `![[...]]` 不支持。
2. **图片**：不内联；点击后占位符变成加载回调，所有图片堆到文章底部（src/client/ui/Reader.tsx 786 行）。不符合“留白内联显示”。
3. **note embed**：完全不支持 `![[另一篇笔记]]`；无递归深度限制、无循环检测。
4. **Callout**：`> [!NOTE]` 渲染成普通引用，不显示类型徽标/图标/颜色。
5. **标签**：`#标签` 行内高亮简单，不支持 `嵌套/标签` 与属性 nexus。
6. **block-id**：`^block-id` 锚点不解析。
7. **frontmatter**：显示为开发者风格虚线框 + `frontmatter` 标题（index.ts 83 行），非可折叠 Properties。

## 三、图片显示缺陷

1. 图片不在 Markdown 原位置渲染。
2. 无加载失败占位、无 304/缓存、无 Vault 路径安全校验之外的提示。
3. 无图片说明/居中。

## 四、文档布局缺陷

1. 右侧阅读区是**窄抽屉**（默认 width 480px，store.ts 96 行），不是文档画布；阅读宽度不足 680px。
2. 正文紧贴抽屉边框、无居中、无最大宽度、无顶部/底部留白。
3. 无画布层级（背景/画布/边框无区分）。
4. 正文底部直接堆叠完整反链列表，顶上是横向小标签 TOC —— 信息架构拥挤。

## 五、编辑体验缺陷

1. 主编辑器是 **textarea**（Reader.tsx 716 行）：无语法高亮、无智能回车、无 search/replace、无软换行控制。
2. 无分屏（Markdown 源码 + 实时预览）。
3. 字号/拼写/主题跟随简陋。
4. Editor 工具栏是多个等权重文字按钮平铺。
5. 大文档性能无保障。

## 六、AI 操作缺陷

1. 顶部长期显示一大排 AI 按钮组（询问/加入上下文/比较……）占满 Document Header。
2. 选区工具栏是编辑区顶部横排大按钮（obw-ai-menu），非选区旁的浮动工具栏。
3. Proposal 为三个大的 `<pre>`（原文/建议文本/Diff 各一块，Reader.tsx 687-703 行），视觉重、非紧凑审查面板。
4. 无冲突内联提示的现代表达；接受/拒绝/重生成以朴素按钮呈现。
5. 无 `⌘K` 命令菜单。

## 七、响应式问题

1. 抽屉最小宽 320，窄屏下主体对话区几乎被挤没。
2. 无 Dock/Focus 模式，无 `Esc` 退出。

## 八、主题问题

1. CSS 大量内联在 client/index.ts 字符串数组（140 行样式），靠 `var(--dsw-alias-*)` 兜底多数深色，明暗主题不一致。
2. 硬编码若干 rgba 白色系/黑色系，深色优化明显（如 toast、diff），亮色下观感差。
3. 圆角/边框数量多而无序。

## 九、可访问性

1. 图标按钮只有 emoji/符号（📄📎📚🤖、←→×），无 aria-label。
2. TOC/按钮无 keyboard focus 样式。

## 十、本轮明确解决范围（Gate 1-5）

- Gate 1：AST Markdown 渲染器（CommonMark+GFM+Obsidian wikilink/callout/embed/frontmatter）+ Markdown Gallery。
- Gate 2：文档工作区（Docked/Focus/宽度记忆）、文档画布、顶部文档栏、Outline/反链/属性 Tab、左侧导航视觉。
- Gate 3：CodeMirror 编辑 + 搜索替换 + 分屏预览。
- Gate 4：浮动 AI 选区工具栏 + 紧凑 Proposal 审查 + 笔记问答入口重构。
- Gate 5：全量回归 + 视觉验收。

不在范围：Notion 数据库、CRDT/协同、Canvas、完整 Obsidian 插件生态、云同步、PDF OCR、法律 Matter。
