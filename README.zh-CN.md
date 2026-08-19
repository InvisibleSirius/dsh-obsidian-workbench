# dsh-obsidian-workbench v1.1.0-alpha.2

> Alpha 2 验收（2026-08-19）：响应式文档头部覆盖 560/620/680/760/840px；原生阅读选区覆盖单行/反向/多行/跨段/底部/自动滚动，以及询问/改写/Esc/外部关闭；仅使用隔离 `obsidian-dev`（3180）与 `fixtures/vault-editor`，生产 3080 未触碰。
>
> 发布门禁（2026-08-18 rc.1 复核）：typecheck 0 errors；lint 0 failed（27 文件）；测试 84/84；
> 真实模型验收 Gate 3A/B（模型链对照）、Gate 4（AI 编辑端到端 27/27）、Gate 5（Sentinel 三问答 22/22）；
> 打包产物安装/卸载/冷启动×3 全通过；Health 版本与 package.json 一致；
> 旧名称 → scoped 名称迁移、成功发布、失败自动回滚、手工回滚已在隔离 Canary（3195）全链路演练通过；
> 生产 3080 全程未受影响。详见 TEST_REPORT.md 与 RELEASE_CHECKLIST.md。

DeepSeek Harness 的 **Obsidian 研究工作台**：以对话为中心，同时阅读本机 Obsidian 笔记、检索知识库、引用原文并安全回写内容。

- 左侧抽屉：Vault 导航（文件树 / 全文搜索 / 标签 / 最近打开）
- 右侧抽屉：Markdown 阅读器（标题目录 / wikilink / 附件 / 原生选区工具栏 / 选中提问 / 前进后退 / 在 Obsidian 打开）
- 文档头部按容器宽度自适应：标题优先、低频操作收纳到“更多”，窄屏自动双行；阅读选区工具栏在多行、跨段、反向与滚动后保持原生选区和稳定锚点
- 对话区完全保持原样：通过「加入上下文」chips 把笔记注入下一条消息；回答用 vault: 引用格式，消息下方自动出现可点击的来源卡片
- 模型工具：obsidian_list_vaults / list_files / read_note / search / get_outline / get_backlinks / get_tags / get_note_metadata / get_context / open_note / index_status，以及受控写入 obsidian_create_note / append_note / update_note（默认关闭）

## 已实现（第一阶段纵向切片）

- 多 Vault 授权（必须用户确认）、激活/切换、自动发现候选；配置持久化于 ~/.dsh/settings.yaml，重启保留
- 默认只读；写入工具开箱即拒；开启后每次写入都走 Harness approval（fail-closed）+ diff 预览 + 原子写 + 备份 + 冲突检测 + 操作日志
- 本地索引：node:sqlite FTS5（CJK 逐字检索）+ 线性兜底；增量更新、删除/重命名/修改、手动重建、索引状态
- 路径防护：../、绝对路径、盘符、NUL、符号链接逃逸（读写双路径）、macOS NFD/NFC 规范化、二进制/超大文件拒绝、排除目录（.obsidian/.trash/.git 等）+ 用户规则
- 引用格式：vault名 + 相对路径 + 可选标题 + 可选行号范围，工具输出、上下文注入、来源卡片共用同一格式

## 安装

环境：DSH 0.1.0-rc.6（npm 全局安装），Node 22.19+，pnpm（插件构建用）。

1. 构建（主机 tsc + 客户端 tsdown；依赖类型从全局 dsh 安装链接）
2. 持久化安装到 web profile（改 profile dependencies+bundles+junction+免重启热装配）

在 Harness 会话内（超级模组注入器可用时）执行：

- dev_install_package，dir 为本插件目录，profile 为 web

手工安装等价步骤：

- 在 ~/.dsh/profiles/web/package.json 的 dependencies 添加
  "@dsh-external/dsh-obsidian-workbench": "link:/绝对路径/dsh-obsidian-workbench"
- 在 dsh.profile.bundles 数组添加 "@dsh-external/dsh-obsidian-workbench"
- 建立 junction：ln -s /绝对路径/dsh-obsidian-workbench ~/.dsh/profiles/web/node_modules/@dsh-external/dsh-obsidian-workbench

## 启动

dsh web 启动后访问 http://127.0.0.1:3080
## 配置（界面）

「设置 → Obsidian 工作台」：

1. 输入 Vault 目录绝对路径（或点「自动发现候选」），点「添加并授权」——授权必须由用户明确确认；
2. 选择激活 Vault；点「重建索引」；
3. 输入框左侧按钮打开导航抽屉，选中笔记后阅读器自动打开；
4. 阅读器操作：「加入上下文」「询问当前笔记/标题/选中文本」「复制定位」「在 Obsidian 打开」；
5. 回答中的 vault 引用会渲染为来源卡片，点击定位到笔记与行号；
6. 上下文 chips 显示在输入框上方（字符预算、截断标记、移除/清空）；未点发送前不会把内容发给模型。

## 测试

- typecheck：tsc --noEmit
- 单元测试：`node --test --test-timeout=30000 test/*.test.mjs`（120 项；默认 118 pass、2 个浏览器 E2E skip，浏览器门禁按环境变量单独运行）
- 构建：bash scripts/build.sh（host tsc + client tsdown）

## 卸载与回滚

1. Harness 会话内：dev_uninstall_package（match 为 obsidian-workbench）或 dev_uninject_plugin；
2. 手工回滚：从 ~/.dsh/profiles/web/package.json 移除本插件的 dependencies 与 bundles 条目；删除对应 node_modules junction；重启 dsh web；
3. 数据：~/.dsh/storages/obsidian-workbench 下索引文件与 settings.yaml 中 obsidian-workbench 段可随时删除；插件从不写入未授权目录。

## 升级

1. git pull（或更新插件目录）后 bash scripts/build.sh；
2. Harness 会话内 dev_reload_package（packageName 为 obsidian-workbench）热重载；
3. 或重启 dsh web（bundles 装配自动加载新版本）。

## 已知限制

- 附件第一阶段只显示名称/路径；图片经严格路径校验后可本地显示，PDF/音频仅提供打开入口；
- heading anchor 为近似 Obsidian 算法（行号引用不受影响，始终精确）；
- 反链匹配覆盖相对路径/文件名/后缀匹配；对 ./ 相对链接与重名笔记的歧义消解为已知限制；
- 大 Vault 首次索引耗时取决于文件数（后续增量）；文件监听使用 fs.watch + 60s 轮询兜底；
- 写入仅支持新建/追加/局部替换，删除功能留待后续阶段；
- 向量检索/OCR/PDF 锚点、法律/学术工作区为后续阶段模块。

## 后续迭代

阶段 2：搜索精修、token 预算可视化、引用跳转增强；阶段 3：frontmatter/tags/wikilink/backlinks 语义面板、最近笔记；阶段 4：写入全量（diff 审批流、备份策略、删除确认）；阶段 5+：Legal Matter Workspace / Authority Table / Evidence Matrix / Academic Research Workspace / OCR-PDF Anchor（独立服务或可组合视图）。
