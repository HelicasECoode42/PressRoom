# PressRoom 典型 Bug 修复记录

记录项目中具有代表性的排版、分页与 PDF 导出 Bug 的**现象、根因、修复方案与回归测试**，方便后续维护者与贡献者快速理解设计取舍，避免重复踩坑。

---

## 1. 跨页段落加粗 / 斜体在字号不一致时出现文本衔接错乱与掉渲染

- **现象**：在「文字角色 → 加粗词」中将加粗词设置为与正文不同的字号（尤其是更小字号）或字体后，包含 `**加粗**` / `*斜体*` 的长段落跨页时，会出现样式断裂、裸露 `**` 星号或页尾/页首衔接异常；同时嵌套写法（如 `***加粗斜体***`、`==**高亮加粗**==`）在预览和 PDF 中解析不一致。
- **根因**：
  1. 分页引擎 `useBookPagination.ts` 按原始字符串 `block.raw` 的 UTF-16 下标硬切为 `sliceStart..sliceEnd`，再各自交给单页正则 `formatInlineCollapsed(item.raw)` 渲染，跨页截断直接把成对 `**...**` 拦腰切断；
  2. 分页二分查找依赖“切片越长、高度单调不减”的前提。未越过闭合 `**` 时前缀按正文字号测高，越过闭合 `**` 后整段瞬间切换成更小的 `bodyStrong` 字号，高度骤降，破坏二分单调性；
  3. `lineBreak.ts` 未禁止在 `**` / `==` / `~~` / 多位脚注 `[^12]` 中间断列；
  4. `escaper.ts` 使用单层正则，无法处理嵌套行内样式，且与预览各自维护一套正则。
- **修复方案**：
  1. 新增共享纯函数模块 [src/core/text/inlineMarkdown.ts](../src/core/text/inlineMarkdown.ts)（`parseInlineSpans` + `renderInlineSliceToHtml`），先基于**整段全文**解析出带精确 UTF-16 偏移的样式片段流，再按 `[sliceStart, sliceEnd]` 裁剪渲染，确保跨页上下两半自动继承外层样式且二分测高严格单调；
  2. [src/core/text/escaper.ts](../src/core/text/escaper.ts) 改为复用 `parseInlineSpans`，预览与 Typst PDF 共享同一套行内语义（含嵌套样式与未闭合单星号/乘号保护）；
  3. [src/core/text/lineBreak.ts](../src/core/text/lineBreak.ts) 禁止切点劈开 `**`、`==`、`~~` 与任意 `[^数字]`。
- **回归测试**：[src/core/__tests__/inlineMarkdown.test.ts](../src/core/__tests__/inlineMarkdown.test.ts)（跨页切片、嵌套样式 HTML/Typst 一致性、孤立星号保护、断行边界保护）。

---

## 2. 场景转场符不易取消 + 纯空行转场在 PDF 中高度膨胀 3 倍

- **现象**：用户插入场景转场符后，难以发现如何移除该位置的转场（此前只能将光标移至下一段第 0 字符按 `Backspace`，且若转场位于章末则彻底无法删除）；此外将转场设为「纯空行」时，PDF 导出的垂直空隙明显大于预览。
- **根因**：
  1. `BookSpreadCanvas.tsx` 对 `scene-break` 块未提供显式删除按钮；
  2. `generator.ts` 在 `sceneBreakSymbol === ''` 时，在 `block(above: gap, below: gap)` 内部又额外输出了 `v(gap)`，导致 PDF 实际空隙为 `3 × gap`（预览为 `2 × gap`）。
- **修复方案**：
  1. 在 [src/ui/BookSpreadCanvas.tsx](../src/ui/BookSpreadCanvas.tsx) 的「改文字 / 调间距」模式下为 `scene-break` 增加悬停可见的「`× 移除转场`」按钮（支持 `Ctrl+Z` 撤销）；
  2. 在 [src/core/typst/generator.ts](../src/core/typst/generator.ts) 中将纯空行转场直接输出为 `#let scene-break() = v(2 * gap)`，与预览保持 `1:1` 高度。
- **回归测试**：[src/core/__tests__/typstCompile.test.ts](../src/core/__tests__/typstCompile.test.ts) 与 `npm test` 全量校验。
