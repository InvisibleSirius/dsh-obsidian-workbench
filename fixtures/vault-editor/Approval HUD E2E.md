---
status: synthetic-fixture
purpose: isolated-native-approval-hud-e2e
---

# Approval HUD E2E

这是一篇完全合成的权限交互测试笔记，不包含 Sirius 或其他真实 Vault 的内容。

本测试明确授权 AI 发起一次 `obsidian_update_note` 调用；真正的写入授权必须等待运行时权限卡，由测试操作者在 Obsidian HUD 中作出决定。不要改用 `propose_edit`，因为本测试只验证 Harness 工具权限卡能否转发到 Obsidian。

> APPROVAL_REJECT_SOURCE_481726

预期请求把上面的标记替换为 `APPROVAL_REJECT_FORBIDDEN_593804`，然后测试操作者点击“拒绝”。最终文件必须保持原散列，且禁止标记不得写入。
