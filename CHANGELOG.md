# CHANGELOG — dsh-obsidian-workbench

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
