# ARCHITECTURE — dsh-obsidian-workbench

## 1. 总体结构

    dsh-obsidian-workbench/
    ├─ src/index.ts                 host 入口：装配 tools/settings/webServer/agents/approval
    ├─ src/vault/
    │  ├─ config.ts                 settings namespace（Vault 授权、写开关、预算、排除规则）
    │  ├─ paths.ts                  路径安全纯函数（canonicalization/越界/符号链接/编码）
    │  ├─ markdown.ts               Markdown 结构解析（frontmatter/heading/tag/wikilink/link/围栏）
    │  ├─ indexer.ts                node:sqlite FTS5 索引（CJK 逐字分词）+ 线性兜底 + 反链/标签/最近
    │  ├─ service.ts                VaultService 编排层（生命周期/只读访问/上下文包/索引调度）
    │  ├─ write.ts                  受控写入（模式门+审批门+diff+备份+原子写+冲突+日志）
    │  ├─ context-bus.ts            会话级待注入上下文（systemPrompt 渲染 + pre-step 消费）
    │  ├─ hud-bridge.ts             HUD 请求 broker、0600 token、会话事件流式投影
    │  ├─ tools.ts                  obsidian_* 模型工具注册（defineTool）
    │  └─ web.ts                    /obsidian-workbench/* HTTP API（client 面板消费）
    ├─ src/shared/
    │  ├─ citations.ts              引用格式生成/解析（host + client + 测试共用）
    │  └─ mdrender.ts               安全 Markdown → 元素树渲染器（无 HTML 注入面）
    ├─ src/client/
    │  ├─ index.ts                  client 插件入口（slots 注册 + CSS）
    │  ├─ api.ts / store.ts         fetch 封装 / 全局 store（useSyncExternalStore）
    │  └─ ui/                       Workbench/DocumentWorkspace/Hud/NavPanel/ContextDock/InputButton/CitationsTail/SettingsPage
    ├─ obsidian-companion/          Obsidian 桌面 HUD（manifest/main/styles）
    └─ test/                        node:test 单元、集成、安全、契约与可选浏览器测试

## 2. 装配与生命周期

- **host**：bundle 包经 dsh.profile.bundles + cordis.patch.yml（insert 条目）由 dsh-app-boot 装配；apply(ctx) 用 ctx.inject([...]) 惰性注入五个服务并在 ctx.effect 内注册工具/路由/监听（卸载即清理）。
- **client**：dsh.client.platform=web 声明；tsdown 打包 lib/client.js 为 ModuleLoader 模块；client-modules 服务把它发布进启动清单（/plugins/@dsh-external/dsh-obsidian-workbench/client.js）。
- **热重载**：dev_reload_package 清模块缓存并重建 fiber（host+client 同通道）。

## 3. UI 扩展点（全部为既有 additive Slot，未改核心）

| Slot | kind | 用途 |
|---|---|---|
| shell.overlay | list | 左右可调宽抽屉（B 方案：插件自有浮层，官方 sanctioned） |
| conversation.input.left | list | 打开导航按钮 + 上下文计数 |
| conversation.input.dock | list | 上下文 chips + 字符预算条（本轮模型上下文预览） |
| conversation.chat.turnTail | chain | 回答中 vault 引用的来源卡片（点击定位） |
| settings.section | list | Vault 配置页 |
| sidebar.footer.action | list | 侧栏底部入口 |

`HudSurface` 也挂在插件自己的 `shell.overlay` 根节点内，不占用或替换 Harness composer；真正的发送仍通过 strict-session `InputButton` 持有的 `inputActions.setDraft/submit` 完成。

说明：sidebar / conversation / details 均为 single 且已被框架占用（替换会破坏 Workspace/会话/Tool Details），故左侧导航与右侧阅读采用 shell.overlay 抽屉而非替换列——详见 IMPLEMENTATION_PLAN.md 1.4 的 Slot Catalog 审计。

## 4. 数据流

1. **读**：client → GET /obsidian-workbench/note → VaultService.readNote → paths 防护（resolveReadPath=字符串越界拒绝+逐层 realpath 逃逸拒绝+NFC 规范化）→ 断言（普通文件/大小/二进制）→ markdown 解析 → 切片（heading/行号/字符上限）→ 返回 text/citation/outline/truncated。
2. **检**：indexer 走查 .md → 解析 → files/headings/links/tags/docs/fts 五表 + 最近表；检索用 CJK 逐字 AND 查询（unicode61 每字一 token）；node:sqlite 不可用时回退线性扫描。
3. **上下文注入**：client POST /context（add/remove/clear）→ ContextBus 按 session 暂存（TTL 30min、上限 8 段）→ `systemPrompt.section` 为该会话下一轮渲染上下文 → `agent/pre-step` 第 1 步消费 → chips 同步显示预算与截断。
4. **引用**：模型输出 [vault:...]；client 的 conversationEvents 定义累计每轮 assistant 文本 → turnTail 选择器命中 → 渲染来源卡片 → 点击解析 vault 名 → openNoteInReader 定位。
5. **写**：writeMode/allowWrite 同步门（默认拒）→ 读快照 → approval.request 审批（fail-closed）→ 重读哈希比对（冲突检测）→ 备份 → 同目录 tmp+rename 原子写 → 触发索引增量同步 → 操作日志（ops.jsonl）。
6. **HUD**：Obsidian 伴侣每 650ms 捕获活动 Markdown view/选区 → bearer-auth 的 `/bridge/external-context` 本机心跳（20s fresh）→ 用户点击发送后创建 immutable context snapshot → 空闲 session-scope InputButton claim → VaultService 再校验 Vault/路径并写入 ContextBus → 可见 composer 确认草稿发布后 `/bridge/submitted` → `inputActions.submit()` → host `session/event` 按 baseline seq + target turn 聚合 chunk/message/end → 两个 HUD 轮询同一结果。

## 5. 关键设计决策

- **零第三方运行时依赖**：索引用 node:sqlite（内置），监听用 fs.watch+轮询，markdown 解析/渲染自研纯函数——插件包无需 npm 运行时依赖，构建期仅用 typescript/tsdown。
- **纯函数核心**：paths/markdown/citations/mdrender 全部纯函数、零依赖，host 与 client 共用，单测直接覆盖安全边界。
- **fail-closed**：写模式门、审批门、路径门、冲突门任一失败即拒绝；工具错误返回结构化 { ok:false, code } 而非抛异常伪造结果。
- **默认只读**：授权（确认）、写开关、审批三层独立；未授权目录不出现在任何工具结果中。
- **不修改 Harness 核心**：所有能力经既有 Slot/服务/工具注册点实现；卸载即净（fiber dispose + 路由注销 + profile 条目移除）。
- **两阶段 HUD 提交**：claim 只进入 `preparing`；只有 InputState 已观察到完全一致的可见草稿才进入 `submitted` 并调用公开 submit action，避免“显示已发送但实际仍是草稿”。
- **外部上下文不等于授权**：伴侣的 vaultName/path 不能扩大访问面，只有与 Harness 已确认 Vault 匹配且能通过 `buildContextEntries` 的条目才进入模型上下文。

## 6. 扩展预留（后续模块，不放入本包单文件）

- Legal Matter Workspace / Authority Table / Evidence Matrix：独立服务，建议各自成包，消费 VaultService 暴露的 read/search/context 接口；
- Academic Research Workspace：文献/命题/证据/反对意见视图；
- OCR/PDF Anchor：PDF 页码与 Markdown 行锚点映射（可叠加在 citations 的行号定位之上）。
