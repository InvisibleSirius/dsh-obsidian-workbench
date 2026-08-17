# RELEASE_CHECKLIST — dsh-obsidian-workbench v1.0.0-rc.1

> 生产发布由外部终端 / Kimi K3 执行（重启承载当前会话的服务会中断本会话工具链）。
> 本清单每项执行后填写：实际命令、exit code、结果。

## 前置条件（发布前逐项确认）

- [ ] 生产 3080 健康（`curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3080/` = 200）
- [ ] 生产日志无 `loaded without registering`、无 `Failed to load plugins`
- [ ] 打包产物存在：`dsh-external-dsh-obsidian-workbench-1.0.0-rc.1.tgz`（sha256 见 TEST_REPORT）
- [ ] 身份契约基线通过：`npm run verify:identity -- --live http://127.0.0.1:3080/` exit 0
- [ ] 全套测试通过：`node --test --test-timeout=30000 test/*.test.mjs` exit 0
- [ ] typecheck / lint / build 通过（见 TEST_REPORT 命令）

## 发布步骤（在外部终端执行）

1. 备份生产 profile（发布脚本自动完成，或手动复核）：
   `cp -r ~/.dsh/profiles/web ~/.dsh/profiles/web.pre-release-$(date +%s)`
2. 执行发布脚本（仅一次重启，失败自动回滚）：
   `TARBALL=/path/to/dsh-external-dsh-obsidian-workbench-1.0.0-rc.1.tgz bash scripts/release-production.sh`
3. 脚本内部顺序（已在 obsidian-verify 克隆 profile 全链路演练通过）：
   备份+sha256 → 基线身份契约 → 移除旧装配 → 安装 tgz → 本地身份契约 → 一次重启
   → 3080 页面 / boot entries 含 dsh-obsidian-workbench / client.js banner / 无引导错误 → live 身份契约
4. 若脚本输出 `[release] SUCCESS`：进入下方发布后验证。
5. 若脚本回滚：检查 `backups/web-profile/<ts>/release 日志`，修复后重试。

## 发布后验证（对照 RESTART_CHECKLIST.md）

- [ ] `curl http://127.0.0.1:3080/obsidian-workbench/health` → { ok:true, pid:<新pid> }
- [ ] `curl http://127.0.0.1:3080/obsidian-workbench/state` → fixture Vault 仍在（settings 持久化）
- [ ] `curl http://127.0.0.1:3080/obsidian-workbench/note?path=...` 读取正常、citation 格式正确
- [ ] boot entries 含 dsh-obsidian-workbench（页面源码 / `verify:identity --live`）
- [ ] `/web-restart`、`/vision-qwen-config` 等既有插件端点存活（回归）
- [ ] 浏览器打开 3080：无 `Failed to load plugins`；工作台抽屉/阅读器/搜索可用
- [ ] live 上下文注入复核（Gate 5 遗留）：新会话中加入笔记到上下文，模型回答能引用笔记内容
  （本会话内受共享 session 污染无法验证；发布重启后生产加载新版 systemPrompt 注入通道，此步必做）
- [ ] 写入开关仍为“关”（默认只读）；`obsidian_create_note` 返回 write_disabled

## 回滚（如需）

`bash scripts/rollback-production.sh`（恢复最近备份 + 重启 + 健康检查；已在克隆 profile 验证）

## 门禁状态（v1.0.0-rc.1，2026-08-18 rc.1 迁移安全演练复核）

| 门禁 | 状态 |
|---|---|
| 类型检查 | PASS（tsc exit 0） |
| lint | PASS（node --check 27 files exit 0） |
| 单元/集成测试 | PASS（84/84：79 + health-version 2 + release-isolation 3） |
| Health 版本契约 | PASS（health.version === package.json.version === 1.0.0-rc.1；硬编码 0.1.0 已移除） |
| DSH_HOME 隔离 | PASS（dsh-paths.sh 单点解析；演练前后生产 profile 三件套 SHA-256 不变；~/.dsh 零写入） |
| 身份门禁 migration preflight | PASS（legacy live 允许、第三身份拒绝、本地产物严格 scoped） |
| 身份门禁 strict（安装后/重启后） | PASS（profile/live 全部 scoped，legacy 即 FAIL） |
| Gate 3A/3B 模型链对照 | PASS（A 13/13；B 16/16；结论：加载插件不影响模型链） |
| Gate 4 真实 AI Proposal 端到端 | PASS（27/27；模型真实调用 obsidian_propose_edit） |
| Gate 5 Sentinel 三问答 | PASS（22/22；含 CitationsTail matched 修复与来源卡片点击定位） |
| 插件身份一致性检查 | PASS（本地 profile + live boot entries；scoped 名修订后） |
| 旧名称 → scoped 迁移演练 | PASS（legacy Canary → rc.1：boot/client/deps/bundles 全规范化） |
| 打包产物安装测试 | PASS（Canary 干净安装 rc.1 → scoped Boot Entry + health 1.0.0-rc.1） |
| 打包产物卸载测试 | PASS（Canary dsh plugin remove → 无残留、0 错误） |
| 冷启动 ×3 | PASS（Canary 3195，3 次连续 200 + health 1.0.0-rc.1 + 0 加载错误） |
| 发布脚本（成功路径） | PASS（Canary，SUCCESS，exit 0，仅一次重启） |
| 发布脚本（失败自动回滚） | PASS（身份不一致包 ×2 复跑 → 自动回滚 → 旧版恢复，exit 1） |
| 回滚脚本 | PASS（SHA256 校验 → 还原 → 旧版重启 → 页面 200，exit 0） |
| Vault 配置/插件设置保留 | PASS（升级后 settings.yaml 原样，/state activeVault 不变） |
| 生产 3080 全程 | 200 未受影响；发布切换待外部操作员执行 |

## rc.1 修订说明（迁移安全，必须随 RC 发布）

- Health 端点版本改由 src/version.ts 运行时读取包根 package.json（此前硬编码 0.1.0，
  rc.0 发布后生产 health 仍报 0.1.0）。
- release-production.sh / rollback-production.sh / dev-profile.mjs 统一经 scripts/dsh-paths.sh
  解析 DSH_ROOT="${DSH_HOME:-$HOME/.dsh}"；备份含 MANIFEST + 三件套 SHA256SUMS。
- verify-plugin-identity.mjs 拆分 --mode migration（发布前，live 允许 legacy 或 canonical，
  拒绝第三身份，服务可达性硬要求）与 --mode strict（安装后/重启后，全链路必须 scoped）。
- release-production.sh 顺序：migration preflight → 安装 → strict local → 一次重启 → strict live。
- 打包产物 sha256（rc.1）：c799e46894b17178cb16ae8c7143395f9336cfb18773ebb5c69d984dfc338688
- 生产发布前置提醒：profile 目录需有 pnpm-workspace.yaml（autoInstallPeers: false）；
  dsh plugin add 的 reconcile 会丢弃 link: 形式 bundle 条目（如 @dsh-external/dsh-super-injector），
  发布后需人工复核 bundle 列表。

## Gate 6 修订说明（打包缺陷，必须随 RC 发布）

- cordis.patch.yml insert.name 与 client banner id：裸名 'dsh-obsidian-workbench' →
  npm 包名 '@dsh-external/dsh-obsidian-workbench'（dsh plugin add 按 scoped 名安装；
  裸名在无 link 环境的干净安装下 loader import 报 ERR_MODULE_NOT_FOUND —— Gate 6 实测）。
- host import 'cordis'/'schemastery' → '@deepseek-ai/cordis'/'@deepseek-ai/schemastery'（peer 同步）。
- release-production.sh 的 boot entries / client.js URL 期望已同步改为 scoped 名。
- 打包产物 sha256（Gate 6 重打包）：11286c87916a7b547e805a3b83e401cf33b1e6a103baa7458fdd6ab3b1dede36
