# TEST_REPORT — dsh-obsidian-workbench v1.2.0-alpha.2

## v1.2 Alpha 2 — Notion-style HUD / 安全加固候选（2026-08-21）

- 实现范围：右侧笔记栏常驻收起按钮；可拖动、缩放、固定、最小化和快捷键唤起的 HUD；活动笔记/选区桥接；问答、Diff 编辑与快速捕获；选区 AI 菜单、`⌘K` 九项命令、斜杠命令、引用回跳和状态记忆。
- 最终质量门禁：`node --check obsidian-companion/main.js`、`node --check scripts/native-obsidian-e2e.mjs`、`npm run typecheck`、`npm run lint`（54 files，0 failures）、`npm run build`、`git diff --check` 全部通过。
- 全量 `npm test`：168 tests，165 pass、0 fail、3 skipped；skip 仍是默认不自动拉起的独立 CDP 环境门禁，不伪报为 pass。
- 伴生运行时安全门禁：只接受 HTTP loopback（`127.0.0.1`、`localhost`、`::1`），拒绝远程地址、HTTPS、userinfo、path、query、fragment；token 必须在当前用户 home 下，且是名为 `bridge-token` 的普通非 symlink 文件，当前 uid、精确 `0600`、长度/格式合规。真实临时 `0600` token 接受，`0644` 与 symlink 均拒绝。
- 隔离 HUD 浏览器门禁：13/13 PASS；右栏常驻按钮可实际向右收起，HUD 打开/关闭/拖动/缩放/固定/模式与命令面板路径通过。证据在 `recovery/alpha6/hud-browser/`。
- 真实冷模型门禁：21/21 PASS；全新空白 session 首条消息获取 `vault-editor/Sentinel测试笔记.md` 上下文，模型准确返回 Sentinel，request header 与 assistant history 都含活动笔记上下文，引用回跳通过，fixture SHA-256 不变。证据在 `recovery/alpha6/hud-cold/`。
- 最终包宿主等价性：安全加固前后两个 tgz 各有 219 个 `package/lib` 文件，逐文件 SHA-256 零差异，排序 hash manifest 同为 `723dc9ce2f93d6b016ab035dd38010c25e8f4ce7f37b2c74a3a237a9981130d0`。包体仅中英文 README、伴生 README、伴生 `main.js` 四文件变化；因此 21/21 冷模型结果覆盖最终包的同一宿主运行代码。证据为 `recovery/alpha6/final-package-audit/host-lib-equivalence.json`。
- 最终固定包：`dsh-external-dsh-obsidian-workbench-1.2.0-alpha.2.tgz`，1,625,606 bytes，227 entries，SHA-256 `26dcc077ce9c54745693a2ce80c61424552b321f8170c0f62ae26ef8fe5cb243`；包名/版本/关键入口与 companion 一致，未包含 node_modules、recovery、backups、bridge-token、`.env` 或 PDF。
- 最终伴生包：`dsh-obsidian-hud-1.2.0-alpha.2.zip`，18,977 bytes，SHA-256 `515925dd6b42842cae7c0839c210c299393c675beb2625b92349e7433e337720`；根目录仅 `manifest.json`、`main.js`、`styles.css`，CRC PASS，`main.js` 与源码及测试 Vault 安装副本相同，SHA-256 为 `cfed1a69a721c855262f705752ae8f508598dfb743b1c61b20bef8dd895524bc`。
- 最终 tgz 已精确发布到隔离 3180，备份为 `backups/web-profile/20260821-110829`；migration preflight、安装、strict local/live identity、单次 profile 重启、页面、client bundle 与新增日志门禁全部 PASS，health=`1.2.0-alpha.2`。
- 最终包浏览器复验：实际打开/手动收起右栏；HUD 问答/编辑/捕获三模式与九项命令可见；无选区时编辑 fail-closed；捕获显示“本地预览，确认后写入”；pin 和模式在重载并重新打开 HUD 后恢复；测试笔记与 Sentinel hash 均未变，两个捕获目标均不存在。证据为 `recovery/alpha6/final-package-browser/result.json`。
- 原生 Obsidian 安装门禁 25/25 PASS：测试 Vault 中 manifest/main/styles 与源码逐字节一致，插件已真实停用再启用并连接 3180；活动 Vault 精确为 `fixtures/vault-editor`，token 权限为 `0600`。
- 原生 Obsidian UI 烟测 PASS：`⌘⇧H` 可双向展开/收起；HUD 可拖动、缩放、固定并持久化；Obsidian 命令面板打开时 HUD 仍位于其上，命令搜索框焦点不被夺走，Esc 关闭命令面板后 HUD 保持展开。最终截图为 `recovery/alpha6/native-obsidian/top-layer-command-palette-final.jpeg`，SHA-256 `a1953a87735575e7fa3e14e94cb2fc4f081bf6ec83a20e7394c2f9d7cdd2ee19`。
- 原生问答与写入边界 PASS：当前笔记问题真实返回 `OBSIDIAN_NATIVE_HUD_SENTINEL_520641` 与 `[vault:vault-editor/Native HUD E2E.md:L8]`；快速捕获在确认前目标不存在，放弃后仍不存在，确认后只在合成 Vault 创建含目标标记的文件；随后 `restore` 8/8 PASS，测试笔记恢复到基线 hash，捕获文件已清除。
- 生产 Host 发布 PASS：同一最终 tgz 经 `backups/web-profile/20260821-111151` 备份后发布到 3080；migration preflight、strict local/live identity、单次 LaunchAgent 重启、页面、client bundle 与新增日志门禁全部通过。当前 health=`1.2.0-alpha.2`、PID 13400。
- 生产冷页面与核心只读 UI PASS：在重启后的新浏览器标签首次加载 3080，插件完成引导；HUD 问答/编辑/捕获三模式、固定、最小化、命令入口可见。真实打开一篇笔记后常驻“向右收起笔记栏”按钮出现并可一次收起，HUD 仍保持可用；临时验收标签随后关闭。
- 生产回滚路径 PASS（非破坏性）：`backups/web-profile/20260821-111151` 的 `package.json`、`cordis.patch.yml`、`pnpm-lock.yaml` 全部通过 `SHA256SUMS`，MANIFEST 精确指向 `DSH_ROOT=$HOME/.dsh`、profile=`web`，且该目录是回滚脚本默认选择的最新备份；备份依赖明确为 Alpha1。未实际降级稳定的 Alpha2。
- Sirius companion 安装与启用 PASS：经用户当场确认，最终 `manifest.json` / `main.js` / `styles.css` 已安装到 `.obsidian/plugins/dsh-obsidian-hud`，三文件 SHA-256 与最终源码逐字节一致；`community-plugins.json` 已包含 `dsh-obsidian-hud`，配置只连接 `http://127.0.0.1:3080` 并仅引用生产 `bridge-token` 路径。
- Sirius 原生只读 smoke PASS：`⌘⇧H` 打开 HUD 后自动识别当前活动笔记并显示“已连接 · 可提问”；同时打开 Obsidian 命令面板时 HUD 仍位于其浏览器 Top Layer 之上，Esc 只关闭命令面板、HUD 保持展开。全程未输入问题、未选中文本、未点击发送、未生成或接受 Diff。
- 生产桥接与写入边界 PASS：bridge/status 为 `source=obsidian`、`vaultName=Sirius`、context/client fresh 且选区为空；活动 Vault 仍为 Sirius，write mode=`ask`，`lastSaveAt=null`、`lastAiEditAt=null`，本轮未写入真实笔记。
- 隔离 3180 已在生产验收后停止；生产 3080 仍返回 `1.2.0-alpha.2`、PID 13400。v1.2.0-alpha.2 的 Host、companion、原生只读 smoke 与回滚路径全部闭环。

## v1.2 Alpha 1 — AI HUD / Obsidian 伴侣（2026-08-21）

- 质量门禁：`npm run typecheck`、`npm run lint`、`npm run build`、`git diff --check` 全部通过。
- 全量 `npm test`：159 tests，156 pass、0 fail、3 skipped；skip 为默认不自动拉起的 header 响应式、layout geometry、HUD browser 三个 CDP 门禁，HUD browser 已另以 `OBW_HUD_E2E=1` 实跑通过。
- 新增自动测试：HUD context/path normalization、`0600` token 与 bearer 鉴权、20s freshness、请求状态机、一会话一活动请求、真实 queued cancellation、host event streaming、HTTP 401、未授权 Vault 拒绝、selection ContextBus、右栏双路径收起柄、Harness HUD 和 Obsidian 伴侣静态契约。
- 隔离浏览器：`OBW_HUD_E2E=1 node --test test/hud-browser.test.mjs` 通过；实际点击右栏打开/收起、HUD 打开/最小化/恢复/快捷键关闭，检查四个快捷动作、四种上下文范围、无水平溢出；证据在 `recovery/alpha5/hud-browser/`。
- 隔离 strict live identity：`DSH_HOME=~/.dsh-obsidian-dev`、profile `obsidian-dev`、3180，health 返回 `1.2.0-alpha.1`，Boot Entry 与 client bundle 均为 scoped identity。
- 真实冷会话：`node scripts/dev-hud-cold.mjs` 全项 PASS。session `session-9e2b8187-fe4d-4de2-8ba4-f484dc3e84a3` 在测试前无 user/assistant message；HUD 自动绑定 `vault-editor/Sentinel测试笔记.md`，首条问题由 broker 两阶段送入 `opencode-go/MiMo V2.5`，最终回答为 `OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291`；`session.history` request header 含 `obsidian_context` 与 Sentinel，assistant message 也含 Sentinel。
- 无写入：`Sentinel测试笔记.md` 前后 SHA-256 均为 `965951b3e5b62d7d720366d060cb71305c2e780006e6df23649e20f22300cd38`；无插件加载或浏览器未捕获异常。证据在 `recovery/alpha5/hud-cold/`。
- 原生 Obsidian UI：`main.js` 通过 `node --check`，manifest/version/desktop-only、活动选区捕获、bearer、原选区冲突保护均有契约测试；执行 live UI 时 Mac 锁屏，`computer-use` 无法自动解锁，故此项明确 pending。
- Harness 固定包：`dsh-external-dsh-obsidian-workbench-1.2.0-alpha.1.tgz`，1,584,576 bytes，SHA-256 `93a0a32c420c3e7449eddefbf1f4f7c99fc0e41f6c0c9bd45bb2963436d00b91`；关键入口存在，未包含 node_modules/recovery/backups/bridge-token/.env/PDF。
- Obsidian 伴侣包：`dsh-obsidian-hud-1.2.0-alpha.1.zip`，9,194 bytes，SHA-256 `0f54740d39ccecdfd91abd9aa6c95b3ac5f8e0def35a4416ae232411a0f328d8`；zip CRC 与 manifest/main/styles 三文件通过。
- 发布脚本回归：首轮以裸相对 tgz 名发布时，pnpm 误按 registry 包解析并 404；`backups/web-profile/20260821-004649` 自动回滚成功，生产恢复 Alpha 4。脚本现于任何备份/安装前将 tgz 规范化为绝对路径，并由 `test/release-isolation.test.mjs` 检查规范化存在且早于 `dsh plugin add`。
- 修复后以同一裸文件名在隔离 `obsidian-dev` / 3180 演练成功，备份为 `backups/web-profile/20260821-004933`；随后生产 3080 发布成功，回滚点为 `backups/web-profile/20260821-004952`。生产 health=`1.2.0-alpha.1`、strict live identity、client bundle 与新增日志门禁全部 PASS，bridge token 权限为 `0600`。
- 生产只读 UI：真实点击右栏打开/向右收起及 HUD 打开/最小化/恢复，收起柄 24×54px、HUD 宽约 388px、无横向溢出；快捷动作/范围/隐私提示/快捷键契约全部 PASS。证据在 `recovery/alpha5/production-hud/`。
- 生产数据边界：Sirius 仍为活动 Vault，write mode=`ask`，`lastSaveAt` 与 `lastAiEditAt` 均为 null；没有改写真实笔记。隔离 3180 已在验证后停止。

## Alpha 4 — 正式启用现场修复（2026-08-20）

- Alpha 3 首次生产切换成功后，在 1280×720 生产页面冒烟中发现左侧笔记导航会被中等宽度响应式 effect 立即关闭；右侧文档工作区、健康端点与插件身份均正常。
- 修复后，中等宽度左导航以临时覆盖层显示且不占对话轨道；宽屏仍保持 dock/inset 模式。
- 发布脚本修复四处中文标点相邻变量展开，生产默认改由 LaunchAgent 重启；实际日志改为 `dsh-web.log`，且只审计本次启动新增日志。
- typecheck、lint（51 文件）、build 通过；完整测试 148 项：146 pass、0 fail、2 skipped。
- Alpha 4 固定包：`dsh-external-dsh-obsidian-workbench-1.1.0-alpha.4.tgz`，1,533,607 bytes，SHA-256 `b663efb67d0169293db1ca1aea20af1a3e0c3f4614a28bbb09700037fa2ff947`。
- 隔离 3180 精确安装：migration preflight、安装后 strict、单次 profile 重启、client bundle 与新启动日志门禁全部通过；1280×720 下左导航为 281px 临时覆盖层，横向溢出 0。
- 生产 3080：备份 Alpha 3 后，以 LaunchAgent 模式单次重启并发布 Alpha 4；health/strict/client bundle/真实新增 `dsh-web.log` 全部通过，LaunchAgent `state=running` 且直接管理监听 PID 41954。
- 生产只读 UI 复验：1280×720 左导航可打开、活动 Vault 仍为 Sirius、横向溢出 0；`lastSaveAt` 与 `lastAiEditAt` 均为 null，本轮未写入真实 Vault。
- Alpha 4 发布前回滚点：`backups/web-profile/20260820-152831`；其中 MANIFEST 与三份生产配置 SHA256SUMS 已由发布脚本校验。

## Alpha 3 候选 — Vault 状态水合与连接终态（2026-08-20）

### 变更边界与基线

- `b0e4525` 已实现 Vault 五态状态机与 Obsidian Callout 渲染。
- 本轮主代理另修：页面刷新水合、空 Vault ready、已连接按钮终态，以及重复重试按钮保护。
- 接管时完整基线为 143 项：141 pass、2 skipped；随后针对性 Alpha 3 回归为 28/28 pass。
- 最终全量为 146 项：144 pass、0 fail、2 skipped。两个 skip 分别是 `header-responsive` 与 `layout-geometry` 的独立 CDP 浏览器矩阵；本轮不把 skip 伪报为 pass。
- 仅允许使用隔离 `obsidian-dev` / `3180` / `fixtures/vault-editor`；未连接真实 Vault，生产 `3080` 未修改、未停止、未重启。

### Alpha 3 针对性回归

- 覆盖 Vault 五态迁移、页面刷新后状态水合、空 Vault（0 文件）ready、已连接按钮终态与重复操作保护：28/28 pass。
- 隔离 `127.0.0.1:3180` 真实浏览器：切换 `vault-editor → fixture` 后，后端返回前 DOM 立即出现“🟡 正在连接 Vault”，约 1.2 秒后收敛；随后切回 `vault-editor` 并打开真实 `Markdown Gallery.md`。
- 真实 Gallery：文档栏宽 560px，标题 `Markdown Gallery — 语法总览` 可见宽 375px、标题溢出 0；五类 Callout 宽 456px、各自溢出 0，整页横向溢出 0。
- 隔离展示页：明色五类正文对比度 13.27—14.00、标题 4.95—7.06；暗色正文 11.99—12.57、标题 8.15—11.51；未再出现黑底黑字。
- Alpha 3 npm 候选包：`dsh-external-dsh-obsidian-workbench-1.1.0-alpha.3.tgz`，SHA-256 `4a8f56faa2e63bcb449cf48472aa27f9daa9c3b77eecfafeceadfac49da99e1d`；包体 1,532,948 bytes。
- 本轮未生成新的持久化浏览器截图，不宣称生产安装或生产 3080 验收通过。

## Alpha 2 — 响应式头部与原生阅读选区（2026-08-19）

### 范围与隔离

- 分支：`feature/header-selection-stability-alpha2`，基线 `4b3ad71`。
- 仅使用 `obsidian-dev` / `3180` / `fixtures/vault-editor`；未连接真实 Vault。
- 生产 `3080` 全程未修改、未停止、未重启。

### Gate 1：响应式文档头部

- `OBW_HEADER_E2E=1 node --test --test-timeout=30000 test/header-responsive.test.mjs`：560/620/680/760/840px、短/英文/中文标题、dirty marker、tooltip、overflow/intersection 全部通过。
- 证据：`recovery/alpha2/gate1-header/geometry.json` 与对应截图；实际 680px 文档请求测得 668px，标题可用宽度 483px。

### Gate 2：原生阅读选区

- `node scripts/dev-alpha2-selection.mjs`：single-forward、single-reverse、three-lines、ten-lines、cross-paragraph、bottom-near、auto-scroll 全部通过；工具栏在 pointerup 前不出现，native selection 保持非 collapsed，`bodyMutations=0`，body node/children identity 稳定，最大 toolbar jitter 为 0px。
- 真实 CDP `Input.dispatchMouseEvent` + `Input.dispatchKeyEvent` 覆盖询问、改写、Esc 与文档头部外部点击关闭；结果 `escClosed=true`、`externalClosed=true`。
- `node --test --test-timeout=30000 test/selection-geometry.test.mjs`：3/3 通过。
- 完整 `node --test --test-timeout=30000 test/*.test.mjs`：118 PASS、0 FAIL、2 SKIP（两个浏览器门禁随后分别运行）。
- 证据：`recovery/alpha2/final-selection/selection.json` 与选择截图。

### 产物

- npm 包：`dsh-external-dsh-obsidian-workbench-1.1.0-alpha.2.tgz`，SHA-256 `f38d08381457b8e1f1b749973e9756780046c7ebd6408465a02a0c3ba4bc2e1f`。
- 隐私清理源码包：`dsh-external-dsh-obsidian-workbench-1.1.0-alpha.2-source.tar.gz`；已排除 `.git`、`node_modules`、`.chrome-v2-profile`、`.playwright-cli`、`recovery`、`backups`、`lib`、`*.tgz`、`.DS_Store` 与 `__MACOSX`（独立校验通过）。

### 变更约束

- 阅读模式仍由浏览器拥有原生 `Selection/Range`；控制器只读取快照，不调用 `Range.addRange()` 或合成 mouseup。
- 选区关闭使用稳定的 dismissal 标记，避免原生选区的 transient `selectionchange` 重新挂载旧工具栏。

## Interaction Architecture V3 — Gate 2（2026-08-19）

基线：`12c31be`，分支 `feature/workspace-interaction-v3`。Gate 1 布局与几何证据未重做。

### 实现

- `AiActionRequest` 保留编辑操作所需字段，并由 `InputButton` 通过 `/obsidian-workbench/context?action=add_ai_action` 发送到 session Context Bus。
- Composer 只显示自然语言意图；Host systemPrompt 以一次性 `AiRequestEnvelope` 隐藏提供 operation、vaultId、path、selectionText、startLine、expectedHash、customInstruction 与仅允许 `obsidian_propose_edit` 的固定约束。
- 第 1 个 agent step 后消费隐藏信封；clear/dispose 同时清理；Proposal 创建/接受/拒绝/撤销与 expectedHash 冲突路径未改写。

### Gate 2 验收

- `npm run typecheck`：PASS。
- `npm run lint`：PASS。
- `npm run build`：PASS。
- `npm_config_cache=/tmp/dsh-obw-npm-cache node --test --test-timeout=30000 test/*.test.mjs`：115 PASS、0 FAIL、1 SKIP。
- `OBW_ANSWER_WAIT=120000 node scripts/dev-gate4.mjs`：31/31 PASS；自然语言 composer/history、真实 `obsidian_propose_edit`、Proposal 不写盘、接受后写入、拒绝/撤销/expectedHash 冲突保护均通过。
- 证据：`recovery/interaction-v3/gate2-ai-request/gate2.json`、`gate4-real-model.json`、6 张截图。
- 备注：默认 npm cache 存在 root-owned 文件，单元测试使用隔离 cache 重跑；未修改生产 3080。

## Interaction Architecture V3 — Gate 3（2026-08-19）

- 层级 token 验收：dock=20、sticky=30、selection=40、popover=50、modal=60、toast=70；Composer 无插件高 z-index。
- AI Selection Toolbar 受 `.obw-doc-body` 视口矩形约束；工具栏和 More 面板根据可用上下空间定位，More 使用 popover token。
- Esc 与外部点击关闭选区工具栏；Proposal 保持在文档 dock，真实 1440×900 高度 194/900（约 21.6%），不超过 35%。
- `node scripts/dev-gate3-layers.mjs`：Gate 3 子集 9/9 PASS；后续 Gate 4 重跑扩展为 12/12。仅使用隔离 3180 与 dev proposal 注入，不调用真实模型、不写 fixture、不触碰 3080。
- 证据：`recovery/interaction-v3/gate3-layers/gate3.json`、`01-selection-toolbar.png`、`02-selection-toolbar-more.png`、`03-proposal.png`。

## Interaction Architecture V3 — Gate 4（2026-08-19）

- Motion tokens：80ms instant、120ms fast、200ms panel、240ms focus；标准 easing 为 `cubic-bezier(.2,.8,.2,1)`。
- 仅动画 dock/track、Focus、Selection Toolbar、Proposal 与保存/撤销/冲突状态；移除 skeleton pulse，未使用大 scale 或 glow。
- `.obw-toast` 现在承载保存/撤销状态，使用 toast=70；Proposal/Toolbar/Focus 分别验收 200/120/240ms。
- `prefers-reduced-motion: reduce` 下 grid、dock、toolbar、proposal、status 的 transition/animation 均为 0，平滑滚动关闭。
- `node scripts/dev-gate3-layers.mjs`：12/12 PASS；其中 reduced-motion、Focus 240ms、Toolbar 120ms、Dock 200ms 均通过。
- 回归：typecheck PASS；lint PASS；115 PASS、0 FAIL、1 SKIP。
- 证据：`recovery/interaction-v3/gate4-motion/gate4.json`、`03-proposal.png`、`04-reduced-motion.png`、`05-focus-motion.png`。

## Interaction Architecture V3 — Gate 5（2026-08-19）

- 真实浏览器 viewport：1280×800、1440×900、1680×950、1920×1080。
- 每尺寸验收 dock/document 边界、Selection Toolbar、More popover、Focus 与 Proposal；`node scripts/dev-gate5-visual.mjs`：28/28 PASS。
- 视觉复审截图：四尺寸 Toolbar；1280 Focus；1440/1920 Proposal；未见 composer/document overlap、裁切或异常大面积浮层。
- Gate 5 首轮发现 1440×900 文档内容宽度可超过 dock，加入 `.obw-doc { max-width: 100%; }` 后四尺寸全部通过。
- 证据：`recovery/interaction-v3/gate5-visual/gate5.json` 与 16 张截图；仅使用隔离 3180、dev proposal 注入与 fixture，不写真实 Vault。

## rc.1 迁移安全修复 + 生产发布演练（2026-08-18，不发布生产）

环境：同上。隔离 Canary：DSH_HOME=~/.dsh-obw-release-canary，profile=web-migration-canary，端口 3195，
RESTART_MODE=profile。生产 3080 全程未修改/未重启，三轮演练前后 production profile
package.json / cordis.patch.yml / pnpm-lock.yaml SHA-256 全部不变，页面始终 200。

### 修复与测试

- Health 动态版本：src/version.ts 运行时读包根 package.json；health 硬编码 0.1.0 已移除。
  test/health-version.test.mjs（2 测试）：PLUGIN_VERSION === package.json.version；
  HTTP 层 health.version === package.json.version 且 ≠ 0.1.0。
- DSH_HOME 隔离：scripts/dsh-paths.sh 统一 DSH_ROOT="${DSH_HOME:-$HOME/.dsh}"；
  release/rollback/dev-profile 全部改走 DSH_ROOT；备份含 MANIFEST（dsh_root/profile/时间/tarball）
  + SHA256SUMS（package.json/cordis.patch.yml/pnpm-lock.yaml 三件套）。
  test/release-isolation.test.mjs（3 测试）：路径解析隔离；脚本无 ~/.dsh 硬编码静态断言；
  身份门禁模式矩阵（legacy→migration PASS/strict FAIL；canonical→strict PASS；第三身份→FAIL）。
- 身份校验双模式：verify-plugin-identity.mjs --mode migration|strict（详见 CHANGELOG）。

### 演练结果（证据 ~/dsh-release-evidence/rc1-rehearsal/，含 EVIDENCE.sha256）

- 旧形态 Canary 基线：bundle/dep 均为裸名 dsh-obsidian-workbench（legacy tgz 0.1.0），
  旧短名启动成功，Boot Entry=dsh-obsidian-workbench，legacy client URL 200 / scoped 404，页面 200。
- 成功路径（exit 0，SUCCESS）：migration preflight PASS（legacy 被允许）→ 备份三件套 + shasum -c OK →
  旧装配删除 → rc.1 scoped 安装 → strict local PASS → 仅一次重启（日志计数=1）→ 页面 200 →
  health version=1.0.0-rc.1 → Boot Entry 仅 scoped → scoped client.js 200 / legacy 404 →
  日志 0 条 loaded without registering / Failed to load plugins → deps/bundles 均规范化 scoped →
  settings.yaml 中 Vault 配置原样保留（/state activeVault 不变）。
- 失败自动回滚（exit 1，×2 复跑一致）：身份不一致包（scoped 包名 + legacy loader/banner）
  → 安装成功但重启后 strict live 检出 boot entries 缺 scoped → 自动回滚 →
  三件套与备份逐字节一致 → 旧版 0.1.0 重启 → 页面 200 → 原因与结果写入 profile release 日志。
- 手工回滚（exit 0）：再次升级 rc.1 成功后运行 rollback-production.sh →
  备份 SHA256 校验 OK → 恢复 legacy → 旧版 0.1.0 重启 → 页面 200 → Boot Entry 回到 legacy。
- 干净卸载：dsh plugin remove 后重启 → 页面 200、boot 无 obsidian 条目、deps/bundles 无残留、0 错误。
- 干净安装 rc.1：dsh plugin add 后重启 → scoped Boot Entry、health 1.0.0-rc.1。
- 冷启动 ×3：三次均 page 200 + health 1.0.0-rc.1 + scoped Boot Entry + 0 引导错误。
- 质量门禁：typecheck 0 / lint 0（27 文件）/ build 0 / 测试 84/84（79 + health 2 + 隔离 3）。

### 已知差异（演练环境，非缺陷）

- Canary 的 pnpm-lock.yaml 为本地重新生成（生产 lockfile 内 link: 相对路径按原目录深度书写，
  直接复制会在新 Home 下产生错误符号链接）；内容与生产等价（同依赖集 + legacy tgz）。
- Canary profiles/node_modules 符号链接森林复制自生产（仅链接不复制内容）；
  其中 dsh-obsidian-workbench 链接被有意跳过，由 profile 内 legacy tgz 安装提供旧形态。
- dsh plugin add 的 reconcile 会在 bundles 中丢掉 link: 形式的 @dsh-external/dsh-super-injector
  （remove 后自愈）；与 workbench 身份无关，生产发布时需人工复核该条目。
- Canary 关键前提：profile 内需 pnpm-workspace.yaml（autoInstallPeers: false + nodeLinker: hoisted），
  否则 pnpm add 会从公网 registry 解析 @deepseek-ai peer 并失败（404）。生产 profile 已有此文件。

---

日期：2026-08-17（Gate 0-7 + 本轮 Gate 3B—6 连续推进）
环境：macOS（arm64）/ Node v24.14.0 / pnpm 11.22.0 / DSH CLI 0.1.0-rc.6 全局安装
隔离 profile：obsidian-dev（3180，link 安装）；obsidian-verify（3190，tgz 打包产物安装）；
gate3-min（3280，最小 profile）；rc-verify（3290，Gate 6 干净克隆安装/卸载）
隔离 Home：~/.dsh-obsidian-dev（独立 settings.yaml + credentials；生产 ~/.dsh 不写）

## 1. 类型检查

命令：npm run typecheck（tsc -p tsconfig.json --noEmit）
exit code：0
结果：0 errors（host + client 全部源文件）

## 2. lint

命令：npm run lint（node scripts/lint.mjs，对 lib/ 全部产物 node --check）
exit code：0
结果：26 files checked, 0 failed（基线未配置 eslint，语法层 lint 作为发布门禁）

## 3. 单元 / 集成测试（源码产物）

命令：node --test --test-timeout=30000 test/*.test.mjs
exit code：0
结果：79 pass / 0 fail（Gate 3B 起多次运行均 79/79）

覆盖（新增部分）：
- proposals（Host accept/reject/undo + session/vault/path 对应断言）
- dev-inject（门控组合/注入→拒绝→接受→撤销→hash 冲突→关闸 404）
- ask-context（8 个：askNote/askHeading/askSelection 统一命令构造）
- 原有：paths(11) markdown(5) citations(2) mdrender(4) indexer(6) service-index(2)
  context-bus(11) context-entries(2) write(11) editor 等（见 Gate 0-7 记录）

## 4. 构建与打包

命令：npm run build（bash scripts/build.sh：tsc + tsdown）
exit code：0
命令：npm pack
exit code：0
产物：dsh-external-dsh-obsidian-workbench-1.0.0-rc.1.tgz
完整性（rc.1，2026-08-18 最终回归后）：sha256 = c799e46894b17178cb16ae8c7143395f9336cfb18773ebb5c69d984dfc338688
（含 Health 动态版本 + DSH_HOME 隔离 + 身份双模式修复；受控位置搜索确认无同名异内容文件）
历史：rc.0 sha256 = 11286c87916a7b547e805a3b83e401cf33b1e6a103baa7458fdd6ab3b1dede36

## 5. 插件身份契约

命令：node scripts/verify-plugin-identity.mjs --profile ~/.dsh-obsidian-dev/profiles/obsidian-dev --live http://127.0.0.1:3180/
exit code：0（Gate 6 实测：本地 profile PASS + live boot entries PASS）
Gate 6 修订：insert.name 与 client banner id 从裸名 'dsh-obsidian-workbench' 改为
npm 包名 '@dsh-external/dsh-obsidian-workbench'（与 dsh-noema 同约定）。
原因（Gate 6 实测发现）：dsh plugin add 按 scoped 名安装，loader import(name) 用裸名
在干净安装（无 link 环境）下 ERR_MODULE_NOT_FOUND；host peer 'schemastery'/'cordis'
同样改为 scoped '@deepseek-ai/schemastery'/'@deepseek-ai/cordis' 才可在隔离 Home 解析。

## 6. Gate 3A/3B：模型链对照（真实模型）

- 3A（3280 gate3-min 无插件）：13/13 PASS —— 1+1=？→ 1+1=2；session.history 含 user/assistant message
- 3B（3180 obsidian-dev 加载插件）：16/16 PASS —— 同上 + __DSH_BOOT__.entries 含插件 +
  工作台 UI 挂载 + host health + 无加载错误
- 对照（ab-comparison.json）：A/B 均通过 —— 加载 dsh-obsidian-workbench 不影响模型链
- 证据：recovery/gate3-evidence/{a-min-no-plugin,b-with-plugin,ab-comparison}.json

## 7. Gate 4：真实 AI 编辑端到端（3180 + fixtures/vault-editor）

命令：node scripts/dev-gate4.mjs
结果：27/27 PASS —— Vault 连接/打开/编辑模式/选区/AI 改写指令填 composer/发送/
指令入 history/模型真实调用 obsidian_propose_edit（session.history tool 事件，seq=154 起）/
Diff 卡/Proposal 创建时磁盘不变/拒绝（UI+磁盘不变）/第二次真实调用/接受后磁盘变化/
撤销恢复/第三条 Proposal/外部修改/expectedHash 冲突接受被拒（应用冲突提示）/冲突不覆盖/
fixture 还原/无未捕获异常。全程未使用 dev-inject 注入设施。
证据：recovery/gate4-evidence/gate4.json + 01~05 截图

## 8. Gate 5：Sentinel 真实笔记问答（3180）

命令：node scripts/dev-gate5.mjs
结果：22/22 PASS —— 询问当前笔记 / 询问当前标题 / 编辑模式选中 Sentinel 行 + AI 菜单“询问”：
均无需先手动“加入上下文”；request/header.system（renderPrompt 产物）证明 obsidian 上下文与
OBSIDIAN_LIVE_CONTEXT_SENTINEL_847291 进入模型请求；模型准确返回 Sentinel；回答含
[vault:vault-editor/Sentinel测试笔记.md:L6-L6] 引用；点击来源卡片（.obw-cite）→ Reader 打开定位。
**发现并修复真实缺陷**：conversation.chat.turnTail 是 chain slot，selector 结果经框架作为
`matched` prop 注入；CitationsTail 此前读 props.citations（永远为空）导致来源卡片从不渲染。
证据：recovery/gate5-evidence/gate5.json + 01~04 截图

## 9. Gate 6：Release Candidate 验收（隔离环境）

命令：node scripts/dev-gate6.mjs
结果：20/20 PASS —— typecheck/lint/build/79 测试 / npm pack（新 sha256 见上）/ 身份契约（本地+live）/
3180 连续冷启动 ×3（boot entries + client.js 200 + host health + 0 加载错误）/
rc-verify 干净克隆 + dsh plugin add tgz 安装 → 启动全绿 → remove → 启动无插件 0 错误 /
Gate 3A/B 对照 + Gate 4（27/27）+ Gate 5（22/22）证据复核 / 全部隔离日志无
loaded without registering、Failed to load plugins。
证据：recovery/gate6-evidence/gate6.json

## 10. 发布/回滚脚本（隔离环境已演练；生产发布留给外部操作员）

- 成功路径 / 失败自动回滚 / 回滚脚本：Gate 0-7 已在 obsidian-verify 克隆 profile 演练通过
  （见 RELEASE_CHECKLIST.md 门禁表）；本轮仅修订 release-production.sh 的 boot/client URL 期望
  为 scoped 名（@dsh-external/dsh-obsidian-workbench），逻辑未变。
- 生产 3080 在整个开发期间持续 200，未被重启或修改（本会话未执行发布切换）。

## 已知限制（如实记录，不阻塞 v1.0.0-rc.1）

- 生产 live 上下文注入复核（Gate 5 遗留）：需发布重启生产后按 RELEASE_CHECKLIST 执行
  （本会话内共享 session 污染无法验证；隔离环境已 22/22 验证）。
- 审批 UI 交互（approve/reject 按钮）未在浏览器全流程演练：翻转写开关会改共享 settings
  影响生产可见状态，已用单元/集成测试覆盖审批语义（fail-closed、allowed-once、冲突取消）。
- lint 为语法层（node --check），未引入 eslint（基线无配置，避免新依赖）。
- Gate 6 打包产物 sha256 与 Gate 0-7 不同：原因是有意修复（CitationsTail matched +
  scoped loader name），非回归。

---

日期：2026-08-21（1.2.0-alpha.3 / Obsidian HUD 权限转发正式启用）

## Alpha 3 权限转发回归

- typecheck：PASS，0 errors。
- lint：PASS，54 files checked / 0 failed。
- build：PASS。
- tests：169 total / 166 pass / 0 fail / 3 skipped；跳过项为显式关闭的浏览器矩阵。
- companion syntax：`node --check obsidian-companion/main.js` PASS。
- identity：本地 strict PASS；生产发布脚本的 migration、安装后 strict、boot、client bundle 全 PASS。

## 真实 Obsidian canary（3180）

- preflight 18/18 PASS；installed 25/25 PASS。
- 合成笔记真实调用 `obsidian_update_note` 后，Obsidian HUD 显示工具名、替换预览、“拒绝 / 允许一次”及等待权限状态。
- 权限未批准并超时后写入 fail-closed；合成文件 SHA-256 保持 `e38b3215825a1e8a2bf40ef263073a31382d07091fcd31392010138ce6fe9ddd`。
- 误触一次“允许一次”仅影响合成夹具；自动备份已保留，恢复后原件与备份散列一致。没有对 Sirius 执行写入测试。
- 权限卡截图：`artifacts/obsidian-approval-hud-alpha3-canary.png`。

## 生产启用（3080 + Sirius）

- Host：`1.2.0-alpha.3`，PID 30863，包 SHA-256 `861ef9cbebf22b6201ab44c09a09187e4a7d9fe8e17a9961ab14f1ace03f2c98`。
- Host 备份：`backups/web-profile/20260821-131826`。
- Sirius companion 备份：`backups/obsidian-companion/20260821-131847/dsh-obsidian-hud`。
- Sirius 安装文件与 Alpha 3 源文件散列逐项一致；第三方插件已停用/启用以加载新代码。
- 生产 bridge status：Sirius context/client 均 fresh，queued=0，active=0。
- 生产只读冒烟：HUD 显示当前选区并“已连接 · 可提问”；`lastSaveAt=null`、`lastAiEditAt=null`，未修改真实笔记。
- 生产截图：`artifacts/sirius-alpha3-production-smoke.png`。
- 3180 canary 已停止；3080 LaunchAgent `local.deepseek-harness-web` 运行中，last exit code=0。
- 最终回归后的首个 8 秒 health 探测短暂超时；未重启，随后连续三次 HTTP 200，耗时均低于 1ms，PID 保持 30863。
