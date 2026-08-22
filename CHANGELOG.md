# CHANGELOG — dsh-obsidian-workbench

## 1.2.0-alpha.7（2026-08-22）小鲸鱼头顶思考气泡

### 修复

- Harness 与 Obsidian HUD 的思考气泡锚点从鲸鱼右上方尾巴附近移动到头顶，并改为向左上方漂移。
- Harness 端使用内置 DeepSeek 品牌蓝主题变量，Obsidian 端对应使用浅色 `#4176E6`、深色 `#5686FE`，避免主题强调色把鲸鱼染成非品牌色。
- 双端 UI 契约新增气泡头顶坐标、禁止尾部 `right` 锚点、品牌色和动画漂移方向回归检查。

## 1.2.0-alpha.6（2026-08-22）DeepSeek 小鲸鱼 HUD

### 新功能

- Harness 启动按钮、最小化状态、HUD 标题、文档工作区建议卡，以及 Obsidian Ribbon、悬浮按钮和原生 HUD 标题统一使用 DeepSeek 小鲸鱼图标。
- 请求处于 queued、preparing、submitted 或 streaming 时，鲸鱼以轻微起伏和思考气泡表示正在处理；空闲和终态恢复静态。
- Obsidian 原生 HUD 的“回答完成”独立为蓝色流动高光状态；严格保留四个字，不附加省略号或额外字符。

### 可访问性与回归

- 鲸鱼和完成状态动画均支持 `prefers-reduced-motion`，系统要求减少动态效果时保留可辨识颜色并停止动画。
- 新增双端 UI 契约，禁止重新出现 `sparkles` 或 `✦`，并验证完成状态类、关键帧、版本与安装文件一致性。
- 完整自动测试：169 项，166 pass、0 fail、3 项独立浏览器矩阵按默认配置跳过；typecheck、lint、build 与原生伴侣安装检查通过。

## 1.2.0-alpha.5（2026-08-21）修复展开 HUD 的浅色主题背景

### 修复

- 修复 Harness 浅色主题未定义 `--dsw-alias-bg-layer-0` 时，回答区回退到 `#14151a` 并以 58% 透明度覆盖，形成整块深灰背景和低对比文字的问题。
- Harness 回答区改为使用 `--dsw-alias-bg-layer-1`；Obsidian companion 回答区同步使用 `--background-primary`，两端都直接跟随当前明暗主题。

### 回归

- 增加样式契约，禁止 HUD 回答区重新引用缺失的 layer-0 深色 fallback，并确认 companion 使用主题主背景。

## 1.2.0-alpha.4（2026-08-21）移除阻塞式命令遮罩

### 修复

- 移除 Harness 与 Obsidian HUD 自有的 `⌘K` 命令面板、入口按钮和半透明 backdrop，彻底消除面板本体不可见时灰色遮罩锁住问答区的问题。
- HUD 标题提示改为“输入 / 查看命令 · ⌘⇧H 开关”；模式页签、快捷动作与 `/` 中文斜杠命令继续提供原有能力。

### 回归

- UI 契约明确禁止双端构建重新包含 `⌘K`、palette DOM 或 palette 样式；保留 `⌘⇧H` / `⌘⇧Space` 开关与斜杠命令测试。

## 1.2.0-alpha.3（2026-08-21）Obsidian HUD 权限接力

### 修复

- 修复 Obsidian HUD 发起的编辑任务在 Harness 工具请求权限时只在网页端显示审批卡、原生 HUD 一直停留在“AI 正在回答”的问题。
- 新增只面向 Obsidian-origin 活动请求的 `approval/request` 应答器；其他 Harness 请求继续委托原生审批界面。

### 安全与交互

- 原生 HUD 显示工具名、审批原因以及“拒绝／允许一次”；一次性决定通过既有 `0600` bearer token 本机桥回传。
- Host 同时校验 HUD request、origin、session、approval ID 和 pending 状态；跨请求、重复点击、过期审批均 fail-closed。
- 会话关闭、插件卸载或 AbortSignal 中止时，未决审批自动解析为 `cancelled`，不残留悬挂授权。

### 回归

- 新增审批状态机、来源隔离、一次性决定、鉴权、ID 不匹配和 UI 契约覆盖；完整自动测试为 169 项，166 pass、0 fail、3 个浏览器门禁默认 skip。

## 1.2.0-alpha.2（2026-08-21）HUD 工作台与受控 Diff

### 原生 HUD 顶层加固

- Obsidian companion HUD 改用手动 Popover Top Layer；Obsidian 后续挂载命令面板、菜单、提示面板或模态框时会重新提升 HUD，避免被应用自身界面遮挡。
- 旧 Electron 环境保留接近 CSS 上限的固定层级回退，并新增 Top Layer 生命周期发布契约。
- 普通 Obsidian 浮层不再触发 hide/show，避免抢走快速切换器或命令面板的键盘焦点；竞争界面同为浏览器 Top Layer 时，重新提升 HUD 后恢复原控件焦点与文本选区。
- `Esc` 收起逻辑增加外部浮层与实际焦点双重门禁，关闭 Obsidian 命令面板或快速切换器不再连带最小化 HUD。
- `⌘⇧H` 与 `⌘⇧Space` 由 Obsidian 命令系统正式注册，并保留 renderer capture 回退；同一次物理按键带 250ms 去重，避免双路径把 HUD 连续切换两次。

### 新增

- Harness 与 Obsidian HUD 均新增问答、编辑选区、快速捕获三种模式；支持拖动、缩放、固定、位置/尺寸记忆、`⌘K` 命令面板与中文斜杠命令。
- 原生 Obsidian 选区旁新增 Ask/改写/精简/解释菜单；活动 Markdown 笔记和选区继续自动同步，回答引用可跳回 Obsidian 原位置。
- 回答中的 `vault:` 引用在 Harness HUD 内可打开来源并返回此前阅读位置。

### 安全与写入

- 编辑选区与快速捕获统一为“生成 Diff → 明确确认 → Host 写入”；删除伴侣直接 `replaceRange`、替换原选区和插入光标路径。
- 伴侣将“只连接本机”升级为强制安全边界：只允许 HTTP loopback，并要求配对令牌是当前用户拥有、非符号链接、权限严格为 `0600` 的 `bridge-token` 普通文件。
- Proposal 绑定 HUD request、来源与 session；接受/拒绝时复核归属，替换与追加还会再次复核内容哈希；新建使用独占创建，避免静默覆盖。
- 快速捕获的目标路径走 Vault 相对路径和排除目录校验；确认前不创建或追加文件。

### 回归

- 新增 HUD v2 状态、几何、斜杠命令、桥接意图、提案归属、快速捕获、权限转发与双端 UI 契约测试；完整自动测试为 169 项，166 pass、0 fail、3 个独立浏览器门禁默认 skip。

### 生产发布

- 最终 Host 包已通过回滚安全发布到生产 3080，回滚点为 `backups/web-profile/20260821-111151`；health、strict identity、client bundle、冷页面、右栏常驻收起按钮与只读核心 UI 均通过。
- 经用户当场确认，最终 companion 已安装并启用到 Sirius，配置仅指向 `127.0.0.1:3080`；真实 Obsidian 中 HUD 自动识别活动笔记、显示已连接，并在命令面板打开时保持浏览器 Top Layer。
- 生产只读 smoke 未选中文本、未提问、未发送或确认 Diff；`writeMode=ask`、`lastSaveAt=null`、`lastAiEditAt=null` 保持不变。验收后隔离 3180 已停止。

## 1.2.0-alpha.1（2026-08-21）Notion 式 AI HUD 与 Obsidian 原生伴侣

### 新增

- Harness 网页新增可拖动、最小化的 AI HUD：`⌘⇧Space` 唤起，支持自动/Obsidian/工作台/无上下文四种范围、总结/解释/找矛盾/提取待办、最近提问、Markdown 回答与流式状态。
- 新增 localhost HUD broker：Obsidian 伴侣通过 `0600` 随机 bearer token 同步当前活动 Markdown 笔记和选区；创建问题后由空闲 Harness 会话领取，并通过 `session/event` 将分块与最终回答回传到两个 HUD。
- 新增桌面伴侣 `dsh-obsidian-hud`：活动 leaf/file/selection 自动识别，支持复制回答、替换原选区和插入光标；替换前复核同一文件、同一 Range 与原文未变化。
- 新增安装脚本：精确目标 Vault、覆盖前备份、三文件 SHA-256 一致性校验，不自动修改其它 Vault。
- 新增 HUD broker/路由/UI 契约/浏览器/冷会话门禁及 `recovery/alpha5/` 证据。

### 修复与交互细节

- 右侧笔记栏新增独立边缘收起柄；空白文档、普通 dock、Focus/窄屏文档模式均可手动向右收起，不再依赖有笔记时才出现的标题栏按钮。
- HUD 不覆盖已有 composer 草稿，不在会话生成时抢占；同一会话只承载一个活动 HUD 请求。
- 提交流程拆成“领取/附加上下文 → 可见草稿已发布 → 标记 submitted → InputActions.submit”：修复首轮实测中界面提前显示“已发送”但输入状态机尚未接纳提交的竞态。
- store 的空队列轮询不再无条件 `emit()`，减少每 250ms 的无意义全局重渲染。
- 发布脚本先把 tgz 规范化为绝对路径，避免跨到 profile cwd 后把裸文件名误当成 registry 包；失败路径已实测自动回滚，修复后隔离 3180 与生产 3080 均通过。
- Markdown wikilink visitor 显式使用 mdast `Parents` 联合类型，避免当前 TypeScript/unist 类型组合把父节点误收窄为 `never`。

### 安全与验收边界

- 伴侣提供的路径只作为数据；Harness claim 时仍通过已确认 Vault 与 `VaultService.buildContextEntries` 解析，未授权 Vault 返回 `vault_not_authorized`。
- 自动同步只到本机桥接层；只有明确点击发送后才把上下文放入下一轮模型请求。
- 隔离 3180 冷会话实测：HUD 第一问准确返回 `OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291`，request/header.system 含对应上下文，fixture SHA-256 不变。
- 生产 3080 已发布 `1.2.0-alpha.1`：health、strict identity、client bundle、新启动日志与只读 HUD/右栏浏览器交互通过；Sirius 仍活动、write mode 仍为 `ask`，没有保存或 AI 编辑记录。
- Obsidian 原生窗口点击验收因执行时 Mac 锁屏而尚未完成；源码语法、manifest、冲突保护和打包契约已自动测试，不把锁屏状态伪报为 live pass。

## 1.1.0-alpha.4（2026-08-20）中等视口导航与生产启动门禁

### 修复

- 1120—1439px 中等视口下，左侧笔记导航由 dock 改为临时覆盖层；进入中等视口时自动收起既有 dock，但用户之后点击“笔记”可以正常打开，不再被响应式 effect 立即关闭。
- 发布/回滚脚本中紧邻中文标点的 shell 变量统一使用 `${...}`，避免 Bash 把全角字符吞入变量名导致发布前置阶段异常退出。
- 生产默认重启从 `/web-restart` 改为 `launchctl kickstart -k`，避免生成孤立 3080 进程并与 KeepAlive LaunchAgent 形成 `EADDRINUSE` 重试循环。
- 生产日志映射修正为实际的 `~/.dsh/dsh-web.log`；日志门禁只检查本次启动新增部分，并新增 `ERR_MODULE_NOT_FOUND`、`EADDRINUSE` 检查。

### 验收

- typecheck、lint、build 全部通过；完整测试 148 项（146 pass、0 fail、2 skipped）。
- Alpha 4 使用独立版本号和固定 tgz，避免覆盖已经发布过的 Alpha 3 产物。
- 固定包先在隔离 3180 完成安装与 1280px 左导航复验，再正式部署生产 3080；最终 health 版本、strict 身份、client bundle、LaunchAgent 归属和新增启动日志全部通过，Sirius 配置保持不变且未发生真实笔记写入。

## 1.1.0-alpha.3（2026-08-20）Vault 状态水合与连接终态

### 基础实现

- 承接 `b0e4525`：Vault 五态状态机（disconnected / connecting / indexing / connected / error）与 Obsidian Callout 渲染已纳入候选版本。

### 修复

- 页面刷新时用后端权威状态水合本地 Vault 状态，活动 Vault 可恢复为 connected，旧的非活动 Vault 不残留已连接终态。
- 空 Vault（0 文件）在后端已完成索引时进入 ready/connected，不因文件数为零继续轮询至超时。
- 已连接 Vault 的主按钮显示并保持“已连接”终态，避免重复触发连接。
- 连接失败时只保留一个重试入口，并阻止连接进行中重复点击。

### 验收边界

- 最终全量：146 项（144 pass、2 skipped）；针对性 Alpha 3 回归：28/28 pass。两个 skip 为需独立 CDP 矩阵环境的响应式头部与布局几何测试。
- 隔离 3180 真实 UI 已验证：Vault 切换立即显示 connecting 并收敛；560px 文档栏中的真实 Markdown Gallery 标题与五类 Callout 无横向溢出；明暗 Callout 计算样式可读。
- 本条目不宣称生产安装、生产 3080 或真实 Vault 验收通过。
- 仅使用隔离 `obsidian-dev` / `3180` / `fixtures/vault-editor`；生产 `3080` 未修改、未停止、未重启。

## 1.1.0-alpha.2（2026-08-19）响应式文档头部 + 原生阅读选区稳定性

### 修复

- 文档标题栏改为 container-query 响应式布局：标题获得稳定最小宽度，低频操作进入“更多”，窄屏自动切换紧凑/双行优先级；验证 560/620/680/760/840px 文档宽度无溢出或交叉。
- 阅读模式选区改为原生 Selection 控制器：pointerup 后一帧提交，保留原生 Range，不调用 `Range.addRange()` 或合成 mouseup；多行/跨段/反向/底部/自动滚动选区均保持文本与工具栏锚点稳定。
- 工具栏锚点改用非零 Range fragment、指针邻近度与 focus endpoint；低于 1.5px 的坐标变化去重；阅读 DOM identity 通过 memoization 稳定。
- Esc 与外部点击关闭工具栏时只清除工具栏快照，不让仍由浏览器拥有的原生选区重新挂载旧工具栏。

### 验收边界

- 仅使用 `obsidian-dev` / `3180` / `fixtures/vault-editor` 隔离环境；未连接真实 Vault，生产 `3080` 未修改、未停止、未重启。

## 1.0.0-rc.1（2026-08-18）迁移安全修复 + 生产发布演练（不发布生产）

### 修复

- Health 端点不再硬编码 0.1.0：新增 src/version.ts，运行时从包根 package.json 读取版本；
  /obsidian-workbench/health 返回实际构建版本（本版 1.0.0-rc.1）。
  回归测试 test/health-version.test.mjs 断言 health.version === package.json.version。
- DSH_HOME 隔离：scripts/release-production.sh / rollback-production.sh / dev-profile.mjs
  统一 DSH_ROOT="${DSH_HOME:-$HOME/.dsh}"；设置 DSH_HOME 时不读写 ~/.dsh。
  备份目录新增 MANIFEST（DSH_ROOT / Profile 名）与全量 SHA256SUMS
  （package.json + cordis.patch.yml + pnpm-lock.yaml）。
  隔离测试 test/release-isolation.test.mjs 证明测试 DSH_HOME 下生产 ~/.dsh 零变化。
- 身份校验拆分两个模式（scripts/verify-plugin-identity.mjs --mode）：
  - preflight（migration-aware）：live Boot Entry 允许 legacy 短名或 canonical scoped 名，
    拒绝无法解释的第三身份；本地待发布产物仍严格 scoped。
  - strict（post-install）：package.json.name / cordis.patch.yml insert.name / client banner /
    profile dependencies / bundles / live Boot Entry / Client URL 全部必须 scoped 名，
    不再接受 legacy。
  release-production.sh：发布前 migration preflight → 安装后重启前 strict local → 重启后 strict live。

### 演练（全部在隔离 Canary：DSH_HOME=~/.dsh-obw-release-canary，profile web-migration-canary，端口 3195）

- 克隆生产旧形态（legacy 短名装配）→ rc.1 成功升级：legacy preflight 通过、备份 SHA256 正确、
  旧短名装配删除、scoped 包安装、仅一次重启、页面 200、health version=1.0.0-rc.1、
  Boot Entry 仅 scoped、Client URL scoped、无引导错误、dependencies/bundles 规范化、
  Vault 配置与插件设置保留、生产 3080 全程 200。
- 失败自动回滚：身份不一致包 → 严格检查失败 → 自动回滚 → 配置/lockfile 恢复 → 旧版重启 → 200。
- 手工回滚：rollback-production.sh 恢复备份（SHA-256 校验）→ 旧版重启 → 页面恢复。
- 本轮不运行生产发布、不改生产 profile、不重启 3080、不连接真实 Vault。

## 1.0.0-rc.0（2026-08-17）v1.0 Release Candidate

### 本版本修复（Gate 0-7 + 本轮 Gate 3B—6 连续推进）

- Gate 0 修复：VaultService dispose/ensureIndex 生命周期竞态（索引定时器/DB 在 dispose 后泄漏，测试挂起）
- Gate 1：插件身份契约脚本 scripts/verify-plugin-identity.mjs（包名/注册 ID/patch/banner/profile/boot 全链路比对）
- Gate 2：obsidian-dev 隔离开发 profile + detached 生命周期脚本（scripts/dev-profile.mjs，进程组独立）
- Gate 3 修复：WorkbenchOverlay 挂载时 refreshState（此前抽屉永远显示“尚未配置 Vault”）
- Gate 4：
  - FTS 覆盖路径/标题/frontmatter tags（正文检索不变，docs.raw 保持纯原文）
  - Reader 新增反链区块（点击跳转引用源行）
  - 修复 slot 桥接遇原生 <hr> 触发 React #137 无限渲染（搜索命中切片视图崩溃）→ 映射为 div
  - 修复反链点击误传 heading 导致“未找到标题”→ 改为按引用源行号打开
- Gate 5：
  - 新增“比较两篇”（两篇全文入上下文 + 比较提问草稿）
  - 选中文本改为 selection 条目入上下文 chips（带引用与行号），不再只塞草稿
  - 上下文注入通道重构：form:'notice' 会被折叠为仅摘要 transcript 行、模型不可见（实测）；
    agent/inbox + pre-step 返回值挂载在本环境 dispatch 链不可靠；
    最终采用 systemPrompt section（与 dsh-time-context/dsh-plan-mode 同通道）+ agent/pre-step 第 1 步消费队列，
    buildMessage 改 form:'snapshot'
  - 多 Vault 同名文件歧义：bus/服务层全部按 vaultId+relPath 标识
- Gate 6：
  - gateMode 拒绝与冲突结果写入 oplog（操作结果全量记录）
  - append/update 返回 backupPath（此前备份路径丢失）
  - watcher 测试加固（macOS fsevents 偶发丢事件：双写+12s 宽限）
- Gate 7：
  - 发布脚本 scripts/release-production.sh 与回滚脚本 scripts/rollback-production.sh
    （备份+sha256、基线校验、固定版本安装、身份检查、仅一次重启、健康检查、失败自动回滚；
    在 obsidian-verify 克隆 profile 上成功路径/失败路径/回滚路径全部演练通过）
  - 修复发布脚本健康检查的 bash 陷阱（! printf | grep -q 在 pipefail 下语义错乱）
  - dev-profile 启动自愈：端口被孤儿进程占用时清理后再起
  - 新增 lint 门禁（lib 产物 node --check，24 文件）
  - 版本号 1.0.0-rc.0；TEST_REPORT/RELEASE_CHECKLIST/ROADMAP 全量更新

### 本轮（2026-08-17 接管后）Gate 3B—6 修复与验收

- Gate 3B：scripts/run-gate3-ab.mjs 自包含 A/B 模型链运行器；
  证明加载 dsh-obsidian-workbench 不影响模型链（A 13/13 + B 16/16，真实模型 1+1=2）
- Gate 4：scripts/dev-gate4.mjs 真实 AI 编辑端到端 27/27 —— 模型真实调用 obsidian_propose_edit
  （session.history tool 事件证据）；拒绝/接受/撤销/expectedHash 冲突保护全链路
- Gate 5（真实缺陷修复）：conversation.chat.turnTail 是 chain slot —— selector 结果经框架作为
  `matched` prop 注入组件；CitationsTail 此前误读 props.citations 导致来源卡片从不渲染。
  修复后 Sentinel 三问答 22/22（含点击来源卡片打开定位）
- Gate 6（打包缺陷修复，干净安装必挂问题）：
  - cordis.patch.yml insert.name 与 client banner id 从裸名 'dsh-obsidian-workbench' 改为
    npm 包名 '@dsh-external/dsh-obsidian-workbench'（与 dsh-noema 同约定）。
    裸名只靠 link 环境存在，dsh plugin add 干净安装后 loader import 报 ERR_MODULE_NOT_FOUND。
  - host 源码 import 'cordis'/'schemastery' 改为 '@deepseek-ai/cordis'/'@deepseek-ai/schemastery'，
    package.json peerDependencies 同步修正，隔离 Home 下干净安装可解析。
  - scripts/dev-gate6.mjs RC 验收 20/20：typecheck/lint/build/79 测试/打包/身份契约/
    3180 冷启动 ×3/rc-verify 干净安装+卸载/历史证据复核/全日志无加载错误

### 测试

- 79 项测试（paths/markdown/citations/mdrender/indexer/service-index/context-bus/context-entries/
  write/proposals/dev-inject/ask-context/editor）
- typecheck 0 errors；lint 0 failed（26 文件）；打包产物安装副本上同样通过
- 真实模型验收：Gate 3A/B（模型链对照）、Gate 4（AI 编辑 27/27）、Gate 5（Sentinel 三问答 22/22）
- 打包产物冷启动 ×3、干净安装/卸载、Gate 6 RC 验收 20/20（详见 TEST_REPORT.md）

## 0.1.0（2026-08-16）第一阶段纵向切片

### 新增

- 插件骨架：host（ESM）+ client（tsdown 打包为 ModuleLoader 模块）+ cordis.patch.yml bundle 装配
- 设置命名空间 obsidian-workbench：多 Vault 授权/激活/写开关/字符预算/排除规则，持久化于 settings.yaml
- 左侧导航抽屉（shell.overlay）：文件树、全文搜索（CJK 逐字 FTS5）、标签、最近打开、Vault 切换
- 右侧阅读器抽屉：安全 Markdown 渲染（元素树，无 HTML 注入）、标题目录、wikilink 内部跳转、图片附件白名单显示、前进/后退、宽度拖拽、复制定位、在 Obsidian 打开
- 对话联动：加入上下文 chips（字符预算/截断标记/移除/清空）、询问当前笔记/当前标题/选中文本（写入输入框草稿，不自动发送）、下一条消息自动注入
- 引用与来源卡片：vault 引用格式 + turnTail 来源卡片点击定位
- 模型工具 14 个：obsidian_list_vaults / list_files / read_note / search / get_outline / get_backlinks / get_tags / get_note_metadata / get_context / open_note / index_status / create_note / append_note / update_note
- 受控写入：默认关闭；审批（fail-closed）、diff 预览、原子写、备份、冲突检测、操作日志
- 路径安全：../ 栈式拒绝、绝对路径/盘符/NUL 拒绝、读写双路径符号链接逃逸防护、NFC/NFD 规范化、二进制/超大拒绝、排除规则
- 索引：node:sqlite FTS5 + 线性兜底、增量同步、删除/修改、最近打开、索引状态、重建
- 文档：README.zh-CN / ARCHITECTURE / SECURITY / TEST_REPORT
