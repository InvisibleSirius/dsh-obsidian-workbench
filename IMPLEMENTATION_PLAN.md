# dsh-obsidian-workbench 实施计划

> 版本：0.1（阶段 0 环境审计产物）
> 日期：2026-08-16
> 状态：审计完成，进入阶段 1 纵向切片实现

## 1. 已验证事实（源码 / 运行时 / 实机确认）

### 1.1 Harness 本体

| 项目 | 事实 | 验证方式 |
|---|---|---|
| 版本 | `@deepseek-ai/dsh@0.1.0-rc.6` | `npm ls -g --depth=0` |
| 安装方式 | npm 全局安装（非源码仓库、非 npx） | `~/.npm-global/lib/node_modules/@deepseek-ai/dsh` |
| 源码检查位置 | 该安装目录下 `lib/`、`node_modules/@deepseek-ai/*`（含各包 .d.ts 类型） | 实际读取 |
| 当前运行实例 | `dsh web` 进程，监听 `127.0.0.1:3080`（本会话即运行于其上） | `lsof -nP -iTCP:3080` |
| Profile | `~/.dsh/profiles/web`（web 形态） | profile package.json `dsh.profile.bundles` |
| 包管理器 | pnpm（profile 内）；Node v24.14.0；npm 11.9.0 | 实测 |
| DSH 数据目录 | `~/.dsh`（settings.yaml / sessions / storages / profiles） | 实测 |
| 重启日志 | `~/.dsh/dsh-web.log`；存在多进程 EADDRINUSE 历史（当前仅一个 3080 监听） | 实测 |

### 1.2 插件装配机制（已核实）

- 已装配插件 = `dsh.profile.bundles` 列表 + `cordis.patch.yml` 的 `insert` 条目（如 `dsh-controlled-docx`、`dsh-vision-qwen`）。
- bundle 包通过 `package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`（内容 `- insert: - id: X name: 包名`），重启时由 `dsh-app-boot` 逐层应用。
- 本地插件以 `link:` 依赖 + `node_modules` junction 接入 profile（`~/.dsh/profiles/web/plugins/*` 三个实例均已在线运行）。
- 已有生态插件示例：`dsh-controlled-docx`（纯 host 工具）、`dsh-vision-qwen`（host 工具 + webServer 路由 + client.js）、`dsh-web-restart`（webServer + sidebar.footer.action）。
- 注入器工具链可用：`dev_scaffold_plugin` / `dev_build_plugin` / `dev_inject_plugin` / `dev_install_package`（持久化：改 profile package.json dependencies+bundles + junction + 动态加载，重启后由 bundles 装配）/ `dev_uninject_plugin` / `dev_plugin_status` / `dev_self_test`。当前注入清单为空，注入器自检统计 `install 1✓/0✗`。
- 尚未发现任何 Obsidian / 文件浏览 / 文档阅读 / @file 类插件（现有：docx 交付、视觉 OCR、Kimi 用量、web 重启、plugin-manager、dshmarket、noema、super-injector）。

### 1.3 Host 侧 API（已核实，均有类型文件佐证）

- **工具注册**：`@deepseek-ai/dsh-tools` 的 `defineTool({ name, description, parameters, timeoutMs, output:{schema,render}, execute(args, exec) })`；`ctx.inject(['tools'], t => t.effect(() => t.tools.register(...)))`。执行上下文 `exec` 含 `agent`、`signal`、`deferContext(UserMessage)`、`concludeTurn()`。
- **设置持久化**：`ctx.settings.register(ns, schema, opts)` → `SettingsScope{get/update/replace/watch}`；数据写入 `~/.dsh/settings.yaml`，重启保留。Schema 用 `schemastery`（z）。
- **HTTP 路由**：`ctx.inject(['webServer'])` + `webServer.register({ kind:'exact'|'prefix', path, handler })`（duplicate 会 throw；prefix 匹配 p 及 p/*）。
- **会话/agent**：`ctx.inject(['agents'])`；`agents.get(sessionId)`；事件 `agent/inbox/inserted`（`{agent, message}`）可在下一条用户消息前 `agent.inject(UserMessage)`（vision-qwen 生产验证模式）。
- **审批**：`ctx.approval.request({ agent, toolName, callId, reason, signal })` → `'allowed-once'` 等闭包结果；默认 ask、无应答 fail-closed。
- **消息构造**：`@deepseek-ai/dsh-llm` 的 `createUserMessage({source, content})`。
- **node:sqlite**：可用（SQLite 3.51.2，含 FTS5，Node 24 实验性警告可接受）；`chokidar` 4.0.3 存在于 dsh 全局 node_modules 但插件侧不建议依赖，用 `fs.watch` + 轮询兜底。

### 1.4 Client 侧 UI 扩展点（Slot Catalog，已核实）

客户端插件形态：`window.__ModuleLoader__.load({ id, factory })`（CJS，require('react')），`export const inject = ['slots', ...]`（服务注入声明），`ctx.slots.inject(name, factory)` + `ctx.slots.register({name, id?, order?, label?, select?, inject?}, Component)`。

已核实 Slot（`dsh-client-ui-*` 包 `lib/types/client/contract/slots.d.ts`）：

| Slot | kind | 占用情况 | 结论 |
|---|---|---|---|
| `root` | single | AppFrame | 禁注册（会替掉整个壳） |
| `sidebar` | single | SidebarRoot | **已占用**，不能替换 |
| `conversation` | single | ConversationRoot | **已占用**，不能替换 |
| `details` | single | DetailsPanel | **已占用**，不能替换（否则丢 Tool Details） |
| `shell.overlay` | **list** | 未占用（框架自带条目） | ✅ 官方明示"自有 frame 级浮层的 additive 席位" |
| `sidebar.workspaces` | single | WorkspaceBrowser | 已占用 |
| `sidebar.settings` | single | 设置入口 | 已占用 |
| `sidebar.footer.action` | list | web-restart 等 | ✅ 可加按钮 |
| `settings.section` | list | 通用/模型/插件等 | ✅ 可加设置页 |
| `conversation.input.left/.right` | list | 附件/模型等 | ✅ 可加小控件 |
| `conversation.input.dock` | list | 待办条等 | ✅ context chips 全宽行 |
| `conversation.composer.dock` | list | 统计行 | ✅ 可加只读信息 |
| `conversation.chat.turnTail` | chain | ui-deliverables | ✅ 每轮消息尾部扩展链（来源卡片） |
| `conversation.chat.assistant-actions` | list | 反馈等 | 备用 |
| `conversation.session.header.actions/.utilities` | list | 会话头 | 备用 |
| `conversation.view` | list | chat/trajectory | 备用（整页 tab） |
| `tool.call.toolview` | keyed | 工具视图 | 备用 |

**UI 策略结论（按用户优先级 A/B/C/D）**：
- 左侧笔记导航与右侧阅读区 → 走 **B 方案**：注册 `shell.overlay`（官方 sanctioned 的插件自有浮层席位），渲染两个可调宽抽屉（左：Vault 导航；右：Markdown 阅读器），`pointer-events:auto` 定点层，不触碰任何 core。
- 会话内交互 → A 方案 additive slot：`conversation.input.left`（打开抽屉按钮）、`conversation.input.dock`（context chips + 预算条）、`conversation.chat.turnTail`（引用来源卡片）、`settings.section`（Vault 配置页）、`sidebar.footer.action`（侧栏底部入口）。
- **不需要修改 Harness 核心代码，不需要新增扩展点。** 现有 Slot 足够，理由已在上表记录。
- 回答内可点击来源：模型输出 `[vault:...]` 引用格式，turnTail 扫描收尾消息渲染来源卡片（点击 → 打开阅读器并定位 heading/行）。文件提及机制（`chatFileMentions`）已被 ui-deliverables 占用 single provider，不与其冲突。

### 1.5 工具 API 呈现

- 当前 Harness 已启用 `dsh-tools`（tools 服务）+ `dsh-agent-tool-presentation`；模型经 native schema 调用工具（本会话工具清单即运行时证明）。
- 工具参数 schema：`parameters: { key: { type, required, description } }`（ParameterSchemaSpec）。

## 2. 尚未验证事项（实现中逐项确认）

1. `defineTool` parameters 对 `array`/嵌套对象的支持细节（`ParameterSchemaSpec`）——实现时以类型文件为准，必要时降级为逗号分隔字符串。
2. `fs.watch` 递归监听在大 Vault 的稳定性——已设计轮询兜底 + 手动重建。
3. `settings.section` / `shell.overlay` 在动态（注入）插件下注册的运行时行为——用 dev_inject 实际验证。
4. `tools/pre-execute` 与 `approval.request` 在写入工具上的联动细节——用集成测试验证 fail-closed。
5. 全局安装下 `dsh-web.log` 曾出现多进程争抢 3080 端口——重启验证时注意只保留一个进程。

## 3. 推荐架构

```
dsh-obsidian-workbench/          ← 独立持久化插件包（本项目目录）
├─ package.json                  ← dsh.bundle.patch + dsh.client(web) 声明
├─ cordis.patch.yml              ← insert 条目（id: obsidian-workbench）
├─ scripts/build.sh              ← 构建（适配"无源码 checkout、用全局安装类型"）
├─ tsconfig.json / tsdown.config.ts
├─ src/
│  ├─ index.ts                   ← host apply：tools/settings/webServer/agents/approval
│  ├─ vault/
│  │  ├─ config.ts               ← settings namespace（Vault 授权、写开关、预算）
│  │  ├─ paths.ts                ← 路径 canonicalization/越界/符号链接防护（纯函数）
│  │  ├─ markdown.ts             ← frontmatter/heading/tag/wikilink/link 解析（纯函数）
│  │  ├─ indexer.ts              ← node:sqlite FTS5 索引 + 增量 + 监听 + 兜底扫描
│  │  ├─ service.ts              ← VaultService（读/检索/大纲/反链/标签/最近/上下文）
│  │  ├─ write.ts                ← 受控写入（开关+审批+diff+备份+原子写+冲突检测+日志）
│  │  ├─ context-bus.ts          ← 会话级待注入上下文（agent/inbox/inserted 注入）
│  │  ├─ tools.ts                ← obsidian_* 工具注册
│  │  └─ web.ts                  ← /obsidian-workbench/* HTTP API
│  ├─ shared/
│  │  ├─ citations.ts            ← [vault:path#heading:L..-L..] 生成/解析（host+client+测试共用）
│  │  └─ mdrender.ts             ← 安全 Markdown→元素树渲染器（HTML 转义，无注入）
│  └─ client/
│     ├─ index.ts                ← client plugin（slots 注册）
│     ├─ api.ts / store.ts       ← HTTP 客户端 + 全局 store
│     └─ ui/                     ← 抽屉/导航/阅读器/chips/引用尾巴/设置页
├─ test/                         ← node:test 单元与安全测试（.mjs，零依赖）
└─ docs: README.zh-CN.md / ARCHITECTURE.md / SECURITY.md / TEST_REPORT.md / CHANGELOG.md
```

- **索引存储**：`~/.dsh/storages/obsidian-workbench/<vaultId>.db`（每个 Vault 一个 SQLite；FTS5 全库检索 + CJK 逐字分词查询；node:sqlite 不可用时回退线性扫描，功能不缺失）。
- **默认只读**：`writeMode: 'off'`；写入工具存在但开箱即拒。
- **安装**：`dev_install_package`（写 profile dependencies+bundles → 重启后由 bundles 装配），与注入器同通道，卸载 `dev_uninstall_package`/`dev_uninject_plugin`。

## 4. 修改文件范围

- **Harness 核心**：无修改。（新增核心扩展点：不需要，理由见 1.4。）
- **本插件包**：上述全部文件。
- **用户 profile**：`~/.dsh/profiles/web/package.json`（+1 link 依赖、+1 bundle 名）、`node_modules` junction 一条（均由 dev_install_package 幂等写入，可回滚）。
- **会话工作区**：无其他改动。

## 5. 最小可用版本（阶段 1 纵向切片）

1. 配置 1 个 Vault（设置页 + 自动发现候选列表 + 确认授权）→ 设置持久化；
2. 左侧抽屉：文件树 + 文件列表 + 搜索框（阶段 1 先直连列表，FTS 在阶段 2 完善）；
3. 点击打开 Markdown → 右侧阅读器渲染，对话区不受影响；
4. "加入上下文 / 询问当前笔记 / 询问当前标题 / 询问选中文本" → chips 显示预算 → 下一条用户消息自动注入；
5. 回答含 `[vault:...]` 引用 → turnTail 渲染来源卡片 → 点击定位；
6. 工具 `obsidian_list_vaults/list_files/read_note/get_context/open_note` 可用；
7. 重启后插件仍装配。

## 6. 测试计划

- `npm run typecheck`（tsc --noEmit）
- `npm test`（node --test test/*.test.mjs）：paths（../、绝对路径、符号链接逃逸、NFC/NFD、不存在、超大、二进制）、markdown 解析、citations 格式、mdrender 恶意 HTML 转义、indexer（增删改/搜索/反链/大纲）、受控写入（拒绝/冲突/审批占位/fail-closed）
- `dev_build_plugin` 构建 + tgz
- `dev_install_package` → `dev_plugin_status` 加载验证
- HTTP 冒烟：`curl` 全部只读端点 + 越界请求必须 4xx
- 浏览器冒烟：`curl` 拉取页面资源确认 client 模块被服务
- 重启持久化：`POST /web-restart` → 新进程验证 bundle 装配与工具在线

## 7. 回滚方式

1. `dev_uninstall_package`（或 `dev_uninject_plugin`）卸载；
2. 手工回滚：从 `~/.dsh/profiles/web/package.json` 移除 `dsh-obsidian-workbench` 的 dependencies/bundles 条目，删除 node_modules junction；`~/.dsh/settings.yaml` 中 `obsidian-workbench` 段删除或忽略；
3. Vault 文件只读模式默认开启，插件从不在未授权路径写文件。

## 8. 后续迭代路线

- 阶段 2：FTS5 全库检索精修、heading 定位、token 预算、来源引用跳转；
- 阶段 3：frontmatter/tags/wikilinks/backlinks 语义面板、最近笔记、文件监听完善；
- 阶段 4：受控写入全量（diff 预览、审批流、备份策略、冲突处理、删除确认）；
- 阶段 5+：Legal Matter Workspace / Authority Table / Evidence Matrix / Academic Research Workspace / OCR-PDF Anchor（独立服务或可组合视图，不堆进单文件）。
