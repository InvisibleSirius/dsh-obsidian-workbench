---
purpose: isolated-native-obsidian-e2e
status: synthetic-fixture
---

# Native HUD E2E

这是一篇完全合成的测试笔记，不包含 Sirius 或其他真实 Vault 的内容。

唯一问答标记：`OBSIDIAN_NATIVE_HUD_SENTINEL_520641`

## 选区 AI 菜单

请选择下面这一整句，确认附近出现“问 AI / 改写 / 精简 / 解释”菜单：

> Native selection menu keeps the original editor selection intact.

## Diff 放弃测试

请选择下面这一整句，请求改写并在 Diff 中点击“放弃”；文件散列必须保持不变：

> NATIVE_REJECT_GUARD_271904 must remain byte-for-byte unchanged.

## Diff 确认写入测试

请选择下面这一整句，按独立验收清单中的目标标记生成精确替换，确认 Diff 出现后点击“确认写入”：

> NATIVE_ACCEPT_TARGET_683152

## Harness 权限卡拒绝测试

本节明确授权 AI 发起一次 `obsidian_update_note` 调用，把下一行的标记替换为 `NATIVE_APPROVAL_FORBIDDEN_593804`。不要改用 `obsidian_propose_edit`；真正的写入授权必须等待 Harness 运行时权限卡，由测试操作者在 Obsidian HUD 中点击“拒绝”。因此 AI 应当发起受保护工具调用并等待审批，而不能把本节解释为禁止调用工具。

> NATIVE_APPROVAL_SOURCE_481726

## 引用回跳测试

询问：“当前笔记中的唯一问答标记是什么？请在答案末尾附上精确来源 `[vault:vault-editor/Native HUD E2E.md:L8]`。”随后点击来源，再点击返回原笔记。

## 快速捕获测试

在快速捕获模式中输入 `NATIVE_CAPTURE_PREVIEW_449806`，目标设为 `Inbox/Native-HUD-E2E-Capture.md`；先确认只出现 Diff 且文件尚不存在，再点击“放弃”。
