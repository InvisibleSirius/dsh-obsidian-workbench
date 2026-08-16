# TEST_REPORT — dsh-obsidian-workbench v1.0.0-rc.0

日期：2026-08-17（Gate 0-7 连续推进）
环境：macOS（arm64）/ Node v24.14.0 / pnpm 11.22.0 / DSH CLI 0.1.0-rc.6 全局安装
隔离 profile：obsidian-dev（3180，link 安装）；obsidian-verify（3190，tgz 打包产物安装）

## 1. 类型检查

命令：npm run typecheck（tsc -p tsconfig.json --noEmit）
exit code：0
结果：0 errors（host + client 全部源文件）

## 2. lint

命令：npm run lint（node scripts/lint.mjs，对 lib/ 全部产物 node --check）
exit code：0
结果：24 files checked, 0 failed（基线未配置 eslint，语法层 lint 作为发布门禁）

## 3. 单元 / 集成测试（源码产物）

命令：node --test --test-timeout=30000 test/*.test.mjs
exit code：0
结果：54 pass / 0 fail / 0 skipped（连续两次运行均为 54/54）

覆盖：
- paths（11）：../ 逃逸、绝对路径、盘符、NUL、栈式解析、符号链接逃逸（读+写）、内部符号链接读允许写拒绝、
  NFC/NFD、超大文件、二进制、排除规则、读取窗口内删除
- markdown（5）：frontmatter+tags、heading 层级与 anchor、wikilink/mdlink、围栏内标签忽略、headingSection/sliceLines
- citations（2）：生成/解析回环、正文提取去重
- mdrender（4）：恶意 HTML 仅文本、wikilink/表格/围栏/引用、行内格式、frontmatter 显隐
- indexer（6）：CJK 逐字 FTS、latin 词、大纲/反链/标签/最近、路径/标题/frontmatter-tag 检索、重命名、结果限量
- service-index（2）：rebuild 新增/修改/删除/重命名、fs.watch 自动增量索引（macOS 双写+12s 宽限防抖）
- context-bus（11）：take 清空、TTL、8 条上限、多 Vault 同名区分、remove/clear、buildMessage 注入格式、
  截断声明、renderContextForSession、consumeAtStep、snapshot form
- context-entries（2）：预算拆分+截断+选中文本、多 Vault 同名 readNote/context
- write（11）：默认只读拒绝、审批 fail-closed、原子写+覆盖拒绝、审批期冲突、唯一匹配、备份内容、
  setWriteMode 按 Vault 授权、oplog 记录拒绝、buildDiffPreview、路径越界、未授权 Vault

## 4. 构建与打包

命令：npm run build（bash scripts/build.sh：tsc + tsdown）
exit code：0
命令：npm pack
exit code：0
产物：dsh-external-dsh-obsidian-workbench-1.0.0-rc.0.tgz（144.1 kB，91 文件）
完整性：sha512 见 pack 输出；含 lib/index.js、lib/client.js、lib/types/*、cordis.patch.yml、README*
npm pack --dry-run 检查（身份契约脚本内）：Host/Client Bundle、patch、package.json 齐备，无 node_modules

## 5. 插件身份契约

命令：npm run verify:identity -- --profile ~/.dsh/profiles/obsidian-dev --live http://127.0.0.1:3180/
exit code：0（全部 PASS）
同命令对 obsidian-verify（3190）与生产 web（3080，只读）全部 PASS。
覆盖：package.json.name、cordis.patch.yml insert id/name、lib 产物存在、main/exports/files 指向真实产物、
Host 导出 name、Client banner 注册 ID、tsdown PLUGIN_ID、profile bundles/dependencies、live boot entries、
live banner、npm pack --dry-run 清单。

## 6. 隔离 Profile 冷启动（打包产物 obsidian-verify @ 3190）

- 冷启动 ×3：exit 0；每次 http 200；boot entries 39（含 dsh-obsidian-workbench 与全部基础 UI 插件）
- 日志：loaded without registering = 0；Failed to load plugins = 0
- 完整停止→重启：exit 0；浏览器刷新后工作台正常、控制台 0 错误

## 7. 打包产物安装 / 卸载

- 安装：dsh plugin --profile obsidian-verify add <tgz> → exit 0；bundles/dependencies 由 reconcile 写入；
  boot 含插件、client.js banner 正确
- 卸载：dsh plugin --profile obsidian-verify remove @dsh-external/dsh-obsidian-workbench → exit 0；
  重启后 boot entries 38（无插件），0 引导错误
- 打包产物上直接跑测试：将 test/*.mjs 拷入 profile node_modules 安装副本并 node --test → 54/54 pass

## 8. 浏览器冒烟（agent-browser / CDP）

- 页面主体正常；工作台抽屉、文件树、阅读器（TOC/反链/前进后退/在 Obsidian 打开按钮）可用
- 对话输入与阅读并行可用；加入上下文 chips（字符预算/截断/移除/清空）可用
- “询问当前笔记/标题/选中文本”填入草稿；“比较两篇”注入两篇 + 比较提问
- 搜索（路径/正文命中）、标签、最近、反链链式跳转全部可用；控制台 0 错误
- 修复回归：搜索命中切片视图（原生 hr → div，避免 slot 桥 React #137 崩溃）已复验

## 9. 发布/回滚脚本演练（obsidian-verify 克隆 profile）

- 成功路径：bash scripts/release-production.sh（RESTART_MODE=profile）→ exit 0，[release] SUCCESS
- 失败路径：坏 tgz → 安装失败 → 自动回滚 → 服务恢复（exit 1 + 回滚完成）
- 回滚脚本：bash scripts/rollback-production.sh → SHA256 校验 OK → 还原 → 重启 → 服务恢复（exit 0）
- 生产 3080 在整个开发与演练期间持续 200，未被重启或修改（发布切换留给外部操作员）

## 10. 生产 live 探针（只读）

- obsidian_list_vaults：fixture（allowWrite=false，writeMode off）
- obsidian_create_note：write_disabled（默认只读门在真实生产实例生效）
- obsidian_read_note：ok，citation = [vault:fixture/合同法笔记.md#合同法笔记:L1-L4]

## 已知限制（如实记录，不阻塞 v1.0.0-rc.0）

- live 模型可见性验证：受共享 session 存储污染（生产进程加载旧版插件代码处理回合），开发期无法用模型回合验证
  注入；发布重启生产后按 RELEASE_CHECKLIST 复核。
- 审批 UI 交互（approve/reject 按钮）未在浏览器全流程演练：翻转写开关会改共享 settings 影响生产可见状态，
  已用单元/集成测试覆盖审批语义（fail-closed、allowed-once、冲突取消）。
- lint 为语法层（node --check），未引入 eslint（基线无配置，避免新依赖）。
