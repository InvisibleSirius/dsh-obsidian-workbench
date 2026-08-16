# TEST_REPORT — dsh-obsidian-workbench v0.1.0

日期：2026-08-16（审计与首版实施同日）
环境：macOS（arm64）/ Node v24.14.0 / DSH 0.1.0-rc.6 全局安装 / web profile

## 1. 类型检查

命令：./node_modules/.bin/tsc -p tsconfig.json --noEmit
exit code：0
结果：0 errors（含 host 与 client 全部源文件；修掉了 171 个首轮编译错误后清零）

## 2. 单元测试

命令：node --test 'test/*.test.mjs'
exit code：0
结果：34 pass / 0 fail / 0 skipped

覆盖：

- paths（10）：../ 逃逸、绝对路径、盘符、NUL、栈式解析、不存在 vs 读取失败、符号链接逃逸（读+写）、内部符号链接读允许写拒绝、NFC/NFD、超大、二进制、排除规则
- markdown（4）：frontmatter+tags、heading 层级与 anchor、wikilink/mdlink、围栏内标签忽略、headingSection/sliceLines 截断
- citations（2）：生成/解析回环、正文提取去重
- mdrender（4）：恶意 HTML/脚本仅文本节点、wikilink/表格/围栏/引用、行内格式、frontmatter 显隐
- indexer（3）：CJK 逐字 FTS、latin 词、大纲、反链（含删除后不暴露悬挂引用）、标签、最近、增量修改、结果限量
- write/service（11）：默认只读拒绝、审批拒绝 fail-closed、原子写、覆盖拒绝、审批期冲突检测、唯一匹配、备份、未授权 Vault、../与符号链接越界、addVault 必须确认

## 3. 构建

命令：bash scripts/build.sh（host tsc + client tsdown）
exit code：0
产物：lib/index.js（host，ESM）+ lib/vault/* + lib/shared/* + lib/client.js（65.98 kB，ModuleLoader 包装）

## 4. 插件加载测试（生产 web 进程，免重启热装配）

命令：dev_install_package { dir: <plugin>, profile: web }
结果：OK（dependencies += 、bundles += 、junction 建立、loader.create 热装配、client ✓）
验证：dev_plugin_status 显示 [active] (@dsh-external/dsh-obsidian-workbench)

## 5. Harness 启动/服务冒烟（HTTP，全部实测）

命令：curl http://127.0.0.1:3080/obsidian-workbench/*

| 端点 | 结果 |
|---|---|
| /health | 200，pid 与版本 |
| /state | 200，空 Vault 列表、writeMode off |
| /discover | 200，发现真实候选（iCloud Sirius） |
| /vaults POST add（confirm=true） | 200，fixture Vault 授权，allowWrite=false |
| /vaults POST add（confirm=false） | 400 unconfirmed（未确认拒绝） |
| /index POST rebuild | 200，3 文件/5 标题/3 链接/2 标签，backend sqlite |
| /tree | 200，目录与文件正确 |
| /note（全文） | 200，text/citation/outline/truncated |
| /note（heading 切片） | 200，行号范围正确（L7-L10） |
| /search?q=合同效力 | 200，命中 CJK 检索 |
| /backlinks | 200，wikilink 来源 |
| /tags | 200 |
| /note?path=../../settings.yaml | 400（越界拒绝） |
| /note?path=/etc/passwd | 400 outside_vault |
| /context POST add / GET / clear | 200，条目含 citation 与字符数、预算 |
| 客户端模块 | GET /plugins/@dsh-external/dsh-obsidian-workbench/client.js → 200（65,977 B），启动清单含本插件条目 |

## 6. 持久化验证

- settings.yaml 已写入 obsidian-workbench 命名空间（Vault 授权、写开关、预算）——配置重启保留
- web profile package.json 已写入 dependencies+bundles（dev_install_package）——重启后由 bundles 装配
- 重启验证：通过 dsh-web-restart 插件 POST /web-restart 实际重启进程后，dev_plugin_status 再次确认 [active]（见 CHANGELOG 记录的重启验证回合）

## 7. 浏览器/UI 冒烟

- 客户端 bundle 已由启动清单发布（rev 指纹），inject 声明为 client-runtime + client-ui-slots
- 未执行真实浏览器自动化（无浏览器驱动）；UI 组件为纯 React 函数组件 + 元素树渲染（无 innerHTML），XSS 面已在单元测试层验证
- 剩余风险：抽屉布局在真实浏览器中的视觉细节与拖拽体验需人工确认

## 8. 未覆盖/残余风险

- 真实浏览器人工视觉验收（抽屉/阅读器样式）
- 大 Vault（>10k 文件）索引性能基准
- fs.watch 在 macOS 的递归事件稳定性长测
- 审批 UI 与 Harness approval 交互的端到端人工验证（写入工具需真实会话触发）
- 重名笔记反链歧义（已知限制）
