# Native Obsidian E2E Checklist

此清单只用于 `vault-editor` 隔离 Vault；不得把 Sirius 或其他真实 Vault 内容复制到这里。

## 安全前置条件

- Harness 地址为 `http://127.0.0.1:3180`。
- 配对令牌来自 `$HOME/.dsh-obsidian-dev/storages/obsidian-workbench/bridge-token`，权限必须为 `0600`。
- `/obsidian-workbench/health` 必须返回 `1.2.0-alpha.3`。
- Harness 活动 Vault 必须是 `vault-editor`，路径必须落在本项目 `fixtures/vault-editor`。
- `Inbox/Native-HUD-E2E-Capture.md` 在测试前不存在。

## 原生窗口验收

1. 打开 `Native HUD E2E.md`，确认 HUD 自动显示当前笔记名且连接指示为绿色。
2. 用 `⌘⇧H` 打开、最小化并恢复 HUD；用 `⌘K` 打开命令面板。
3. 拖动 HUD、拖动右下角调整大小、固定到右侧；关闭并重新打开，确认位置、尺寸与固定状态保留。
4. 在编辑器中选中“Native selection menu…”整句，确认浮动菜单包含“问 AI / 改写 / 精简 / 解释”。
5. 直接提问唯一标记，确认答案包含 `OBSIDIAN_NATIVE_HUD_SENTINEL_520641`。
6. 点击答案来源，确认仍打开精确笔记和行；随后执行“返回原笔记”。
7. 选中 `NATIVE_REJECT_GUARD_271904...`，生成改写 Diff 后点击“放弃”，确认文件 SHA-256 不变。
8. 选中 `NATIVE_ACCEPT_TARGET_683152`，生成精确替换 Diff；只有点击“确认写入”后，文件才出现 `NATIVE_HUD_ACCEPTED_905317`。
9. 快速捕获到 `Inbox/Native-HUD-E2E-Capture.md`，确认预览阶段文件不存在；点击“放弃”后仍不存在。
10. 检查 Obsidian 通知、开发者控制台与 Harness 日志，没有插件加载错误、未捕获异常或越权路径。

## 测试后

- 记录 Companion 三文件 SHA-256、插件版本、Obsidian 版本、测试时间和截图路径。
- 记录测试笔记前后 SHA-256；保留 Diff 写入证据，但不得把该结果外推为真实笔记已修改。
- 恢复隔离测试笔记原始内容，移除测试生成的 `.dshbak-*` 和被拒绝的捕获目标（如意外存在则判定失败）。
