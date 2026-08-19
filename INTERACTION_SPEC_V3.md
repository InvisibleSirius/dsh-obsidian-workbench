# Interaction Architecture V3

## 1. 目标与基线

本版本把 Workbench 从 `shell.overlay` 全视口抽屉改为由 Layout Bridge 协调的 Dock Insets。当前基线证据保存在 `recovery/interaction-v3/baseline/`：在 1440×900 阅读模式下，Conversation Scroll 为 `x=280..1440`，Composer Seat 为 `x=280..1432`，文档工作区为 `x=879..1440`；因此会话与 composer 均与文档相交。`geometry-baseline.json` 同时记录 1680×950、1920×1080、1280×800，以及阅读、编辑、分屏和 8 行输入。

Harness 目前没有公开 Dock Insets API，但源码和实时 DOM 提供稳定的协调锚点：AppFrame 的 `[data-shell-overlay]`、ConversationRoot 的 `[data-conversation-scroll]` 与 `[data-composer-seat]`。插件级 Layout Bridge 只使用这些 data attributes，在 AppFrame frame 上发布网格变量并把文档 dock 放入同一 frame 的右侧轨道；不依赖 CSS Module hash，不修改 Harness core，也不使用全局 z-index 竞争。若未来这些 data attributes 被移除，Bridge 必须 fail closed 并记录诊断，而不能退回全视口 overlay。

## 2. 布局模型

### 宽屏（`min-width: 1440px`）

- App frame 轨道为 `left-inset | conversation | doc-inset`。
- 插件左导航打开时宽度为 `clamp(280px, 20vw, 300px)`；关闭时不额外占用空间，但保留 Harness 自身 sidebar 的真实轨道。
- 文档工作区为 `clamp(560px, 40vw, 760px)`。
- Conversation Column 是剩余轨道，最小 480px。
- 文档正文内容保持稳定阅读宽度，辅助栏包含在文档 dock 宽度内，不扩张 conversation。

### 中等宽度（`1120px–1439px`）

- 文档打开时插件左导航自动收起，保留对话 + 文档双栏。
- 文档默认 560px，可拖到 680px；若会话列低于 440px，文档宽度按可用空间收敛。
- Conversation Column 最小 440px；不允许文档覆盖消息或 composer。

### 窄屏（`<1120px`）

- 主工作区采用“对话 / 笔记”切换，不同时呈现两个主工作区。
- 对话模式：文档关闭，composer 正常显示。
- 笔记模式：文档占用主区域，composer 不渲染为可交互区域；返回对话模式后原 composer draft 与滚动位置恢复。
- 左导航使用独立入口或底部/全屏面板，不与 conversation 或文档共享覆盖层。
- 不产生水平滚动条。

## 3. Dock 状态

- **Closed**：面板不存在于布局轨道；开关按钮属于 sticky 控件，不改变消息几何。
- **Docked**：左/右 dock 进入 AppFrame 的实际轨道，Conversation 与 Composer 同步读取 inset；文档宽度拖动实时更新 `--obw-doc-width`。
- **Focus**：文档占用主内容区域，保留左侧导航 inset；对话 composer 进入不可交互的隐藏状态，不通过提升 z-index、pointer-events 穿透或 transform 避让；Esc 与 Focus 按钮返回 Docked/Conversation 状态。

面板最小宽度：左导航 280px（桌面）/ 240px（可单独打开时）；文档 560px；中等宽度 conversation 440px；宽屏 conversation 480px。拖拽边界始终由可用 viewport、左右 inset 和这些下限共同求解。

自动收起规则：窗口进入 1120px 以下自动关闭插件左导航；进入窄屏时关闭文档或切换为单一主工作区；窗口恢复时只恢复用户最近一次明确选择，不在 resize 中自动打开面板。切换笔记只更新文档内容，不重置 conversation scroll owner 或 session draft。

## 4. Layout Bridge 与统一变量

Bridge 只在 `[data-shell-overlay]` 的 AppFrame 父节点存在时激活，并在插件 fiber 销毁时移除属性、变量、观察器与事件监听。发布以下变量：

```css
--obw-left-inset
--obw-right-inset
--obw-chat-min-width
--obw-doc-width
--obw-layout-gap
--obw-motion-instant
--obw-motion-fast
--obw-motion-panel
--obw-motion-focus
--obw-ease-standard
```

Bridge 计算 `left-inset` 时保留 Harness 自身真实 sidebar 轨道，取其与插件左导航宽度的较大值；`right-inset` 为当前文档 dock 宽度，窄屏切换模式为 0。AppFrame 的 `data-dragging` 或 Bridge 自有 `data-obw-layout-dragging` 存在时关闭 grid 与 panel transition，松开后恢复。文档宽度、左导航宽度、当前主工作区和最近 conversation scroll owner 写入插件 store/localStorage；切换笔记不得清除会话 draft 或 scroll position。

## 5. 分层与动画

统一 Layer Tokens：

```css
--obw-z-dock: 20;
--obw-z-sticky: 30;
--obw-z-selection: 40;
--obw-z-popover: 50;
--obw-z-modal: 60;
--obw-z-toast: 70;
```

层级顺序为 App 内容 → Docked 工作区 → Sticky Header → 选区工具栏 → Popover/More → Modal → Toast。Composer 永远属于 Conversation Column 的普通内容/sticky footer，不声明更高层级，不参与文档与 composer 的 z-index 竞争。

Motion Tokens：`80ms` instant、`120ms` fast、`200ms` panel、`240ms` focus，标准曲线 `cubic-bezier(.2,.8,.2,1)`。仅为 dock 轨道、Focus、选区工具栏、Proposal 和保存状态提供过渡；`@media (prefers-reduced-motion: reduce)` 下关闭非必要 transition/animation。拖动期间 transition 为 none；动画中间帧也必须满足几何验收。

## 6. AI 选区与 Proposal 流程

AI 请求分成可见意图与隐藏结构化上下文：

```ts
interface AiRequestEnvelope {
  visibleText: string
  operation: string
  vaultId: string
  path: string
  selection: string
  line: number
  expectedHash: string
  hiddenInstructions: string
}
```

用户可见 composer、会话记录和普通状态只显示自然语言，例如“改写选中的 27 个字，使表达更准确、自然。”不显示 `obsidian_propose_edit`、path、old_text、hash 或工具限制。点击操作后，笔记内出现紧凑状态“正在改写 27 字”，提供“取消”和默认折叠的“查看发送内容”；技术详情只在用户展开时显示。

Selection Toolbar 必须锚定在文档选区，受文档工作区矩形裁切约束；靠近边缘自动翻转，More 不被 header/composer 裁切，Esc/外部点击关闭，文档滚动时重新定位或关闭。Proposal 保持在文档工作区，默认不超过文档可视高度 35%，可折叠；接受、拒绝、冲突都保留现有 expectedHash、原子写入和冲突保护语义，并以平滑收起反馈。

## 7. 几何验收标准

浏览器测试必须在 1440×900、1680×950、1920×1080、1280×800 上覆盖左导航开/关、文档 560/680/760、阅读/编辑/分屏、空 composer、8 行、16 行、Proposal、Outline。对每组采集 `getBoundingClientRect()`，并计算：

```ts
function intersectionArea(a: DOMRect, b: DOMRect): number {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  return w * h
}
```

硬性规则：

- `intersectionArea(composerRect, documentRect) === 0`；
- `intersectionArea(conversationRect, documentRect) === 0`；
- `composerRect.right <= documentRect.left - 12`；
- 对话消息与文档同样不得相交；
- `document.documentElement.scrollWidth <= innerWidth`；
- 动画采样帧与静止帧均不得违反以上规则；
- 任一交叉面积大于 0 直接 FAILED，不能由“按钮可点击”或“提示词不可见”替代。

截图与报告统一存放在 `recovery/interaction-v3/{baseline,gate1-layout,gate2-ai-request,gate3-layers,gate4-motion,final}/`。
