# TEST_REPORT — dsh-obsidian-workbench v1.0.0-rc.0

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
产物：dsh-external-dsh-obsidian-workbench-1.0.0-rc.0.tgz
完整性：Gate 6 重打包 sha256 = 11286c87916a7b547e805a3b83e401cf33b1e6a103baa7458fdd6ab3b1dede36
（含 Gate 5 CitationsTail matched 修复 + Gate 6 scoped-name 修复）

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

## 已知限制（如实记录，不阻塞 v1.0.0-rc.0）

- 生产 live 上下文注入复核（Gate 5 遗留）：需发布重启生产后按 RELEASE_CHECKLIST 执行
  （本会话内共享 session 污染无法验证；隔离环境已 22/22 验证）。
- 审批 UI 交互（approve/reject 按钮）未在浏览器全流程演练：翻转写开关会改共享 settings
  影响生产可见状态，已用单元/集成测试覆盖审批语义（fail-closed、allowed-once、冲突取消）。
- lint 为语法层（node --check），未引入 eslint（基线无配置，避免新依赖）。
- Gate 6 打包产物 sha256 与 Gate 0-7 不同：原因是有意修复（CitationsTail matched +
  scoped loader name），非回归。
