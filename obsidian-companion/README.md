# DeepSeek Harness AI HUD（Obsidian 伴生插件）

这个目录是 `dsh-obsidian-workbench` 的可选 Obsidian 桌面伴生插件。它在 Obsidian 窗口内提供可拖动 HUD，并把“当前笔记 / 当前选区 + 用户明确提交的问题”发送给本机 DeepSeek Harness。

`v1.2.0-alpha.7` 中，Ribbon、悬浮入口和 HUD 标题统一使用 DeepSeek 小鲸鱼。小鲸鱼采用 DeepSeek 官方蓝：浅色主题 `#4176E6`，深色主题 `#5686FE`。请求排队、准备、提交和回答期间，小鲸鱼会轻微起伏，思考气泡从头顶向左上方冒出，不再靠近右上方尾巴；回答结束后，状态文字固定显示为蓝色动画的“回答完成”。系统启用“减少动态效果”时会自动停止动画。

## 隐私与权限

- 只连接本机 HTTP 回环地址（`127.0.0.1`、`localhost` 或 `::1`），默认 `http://127.0.0.1:3080`；远程主机、HTTPS、用户信息、额外路径、查询与片段都会被拒绝。
- 外部请求必须读取当前用户主目录中名为 `bridge-token` 的普通文件；文件必须由当前用户拥有、不是符号链接且权限严格为 `0600`。默认路径为 `~/.dsh/storages/obsidian-workbench/bridge-token`。
- 当前笔记与选区只用于 HUD 上下文预览和本机心跳。只有用户点击“发送”后，对应上下文才会进入当前 Harness 会话。
- Harness 端仍按已授权 Vault 校验相对路径；未授权 Vault 会拒绝请求。
- AI 编辑与快速捕获只创建带请求归属的 Diff；只有用户点击“确认写入”后，Harness Host 才会重新核对 Vault、目标路径、文件哈希和原选区并原子写入。

## 安装

把 `manifest.json`、`main.js`、`styles.css` 复制到目标 Vault：

```text
<Vault>/.obsidian/plugins/dsh-obsidian-hud/
```

然后在 Obsidian 的“设置 → 第三方插件”中启用 **DeepSeek Harness AI HUD**。也可从本项目根目录运行：

```bash
bash scripts/install-obsidian-companion.sh "/绝对路径/你的Vault"
```

## 使用

- `⌘⇧H`：打开或收起 HUD（默认注册为 Obsidian 热键，可在设置中改绑；监听器仍兼容 `⌘⇧Space`）。
- Obsidian 自带命令列表仍提供：`AI HUD：询问当前选区`、`AI HUD：同步当前笔记上下文`。HUD 自有的 `⌘K` 覆盖层已移除；在 HUD 输入框键入 `/` 可选择内联命令。
- 选中文本后可按设置自动弹出 HUD；无选区时自动附带当前笔记。
- HUD 支持总结、解释、找矛盾、提取待办，回答实时回传并可复制；编辑选区与快速捕获始终先显示 Diff，再由用户确认或放弃。
- 小鲸鱼只在处理请求时播放思考动画；失败、取消或空闲状态保持静止，“回答完成”使用独立的蓝色状态动画。
- HUD 打开时进入 Chromium Popover Top Layer；普通 Obsidian 命令面板、菜单或模态框天然位于其下方。只有竞争界面自身也进入浏览器 Top Layer 时才重新提升 HUD，提升前后会恢复 Obsidian 原控件的键盘焦点与文本选区。旧 Electron 环境回退到最高安全 CSS 层级。
- `Esc` 只在不存在 Obsidian 外部浮层、且键盘焦点确实位于 HUD 内时收起 HUD；关闭 Obsidian 自己的命令面板或快速切换器不会连带最小化 HUD。
- `⌘⇧H` 与兼容快捷键 `⌘⇧Space` 只由同一个 capture 监听器处理一次；“AI HUD：打开/收起”命令仍保留在 Obsidian 命令面板中。

Harness 网页必须保持打开并有一个空闲会话；如果当前会话正在生成、输入框已有未发送草稿，问题会排队而不会覆盖用户草稿。
