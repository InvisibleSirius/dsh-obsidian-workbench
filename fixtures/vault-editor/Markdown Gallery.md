---
title: Markdown Gallery
tags: [demo, gallery, 中文]
aliases:
  - 渲染样例
date: 2026-08-18
status: verified
nested:
  level1: a
  level2: b
author: dsh-obsidian-workbench
---

# Markdown Gallery — 语法总览

这是一篇覆盖 Document Workspace V2（Gate 1）全套语法的渲染总览笔记。
下面的内容既用于人工视觉验收，也用于自动化回归测试。

## 段落与换行

这是一段连续的中文段落，用于验证「连续多行必须合成一个段落」这一关键行为——第一行。

此为段落内的软换行，与上文同属一段，不应被拆分为独立的 `<p>`。
以下连续行同理：中间无空行间隔，所有内容均应合并为同一段落。。

这是下一段，前面有空行，因此是独立的段落。行尾两个空格  
产生硬换行，这个片段虽然紧接着上一行，但应在视觉上换行显示。

## 行内格式

**加粗文字**，*斜体文字*，***粗斜体文字***，~~删除线文字~~。

行内代码 `const x = 1;`，包含下划线 `snake_case` 与反引号的转义。

普通链接 [开源许可](https://github.com/) 与自动链接 <https://example.com>。
超长链接 https://example.com/path/very/long/segment/that/wraps/consistently/across/multiple/lines/without/breaking/out/of/the/paragraph/box/and/keeps/wrapping/gracefully

超长单词 thisisareallylongwordthatshouldwrapgracefullywithoutcausinghorizontaloverflowofthecanvasboxandkeepstextreadable

Unicode 与中文标点：「引号」——破折号；中文，逗号。混合English与中文。

转义字符：\*不被强调\*、\#不是标题、\| 不是表格、反斜杠 \\ 原样。

## 引用块

> 这是一个普通引用块，包含连续的多句。
> 这是同一引用块的第二行。

> 多级引用
>
> > 嵌套引用块内容
>
> 回到第一级。

## 无序列表（嵌套）

- 一级项目甲
- 一级项目乙
  - 二级项目乙-1
    - 三级项目乙-1-α
    - 三级项目乙-1-β
  - 二级项目乙-2
- 一级项目丙

混合列表：

1. 有序第一项
2. 有序第二项
   - 无序子项 A
   - 无序子项 B
3. 有序第三项
   1. 嵌套有序 i
   2. 嵌套有序 ii

## 任务列表

- [x] 已完成任务
- [ ] 未完成任务一
- [ ] 未完成任务二
  - [x] 嵌套已完成子任务

## 表格

| 列A | 列B | 列C |
| --- | :-: | --: |
| 中文单元 | 居中 | 100 |
| 很长的单元格内容用于验证横向滚动 | 居中 | 99999 |

| 单列 | 
| --- |
| 只有一个单元格 |

## 围栏代码块

```js
function greet(name) {
  // 语言标记为 js
  return `Hello, ${name}!`
}
```

```python
def greet(name):
    # 语言标记为 python
    return f"Hello, {name}!"
```

## 脚注

这里有一个脚注引用[^1]，还有第二个[^2]。

[^1]: 第一条脚注内容：高保真渲染。
[^2]: 第二条脚注内容：Obsidian Gallery 测试。

## 水平线

---

## Obsidian：wikilink 与标签

内链 [[证据分析]]，带显示名 [[证据分析|证据全文]]，指向标题 [[法律/民法典#合同编]]。

同笔记标题链接 [[#行内格式]] 与块引用链接 [[#表格]]。

标签行内：#法律 #证据/链式标签 与正文文字混合。

> [!NOTE]
> 这是一条提示 Callout。

> [!WARNING]
> 危险警告 Callout 标题[^3]。
>
> - 列表
> - 元素

[^3]: Callout 里的脚注。

> [!INFO]
> Information callout，纯文本。

> [!TIP]
> 技巧提示。

> [!DANGER]
> 危险提示。

## Obsidian：嵌入

图片（占位，无实际附件时显示友好占位或附件缺失提示）：

![[no-such-attachment.png|300]]

笔记嵌入：

![[evidence-note]]

![[evidence-note#另一个标题]]

## 恶意内容安全样本（不应执行/渲染）

<script>window.__pwned = true</script>

<img onerror="alert(1)" src="x">

[javascript 危险链接](javascript:alert('xss'))

[data 危险链接](data:text/html,<script>alert(1)</script>)

正常外链 [https://example.com](https://example.com)。

## 超深嵌套（渲染应安全截断）

- 层级一
  - 层级二
    - 层级三
      - 层级四
        - 层级五
          - 层级六
