# 从一段笔记到一本书

## 技术栈与数据流

PressRoom 在浏览器内完成导入、存储、排版和编译。Vite 构建静态站点，React 19 和 Tailwind CSS 4 负责界面，TypeScript 描述书稿的字段和函数参数。刷新后能恢复的内容取决于 IndexedDB 中实际写入的数据。

| 功能 | 实现 | 阅读问题 |
|---|---|---|
| 文件解码 | [parsers.ts](../src/infra/parsers.ts)、Mammoth、JSZip | DOCX 取出纯文本后哪些样式还能保留？为什么 EPUB 按 spine 排序？ |
| 分章与语义块 | [textCleaner.ts](../src/core/text/textCleaner.ts)、[ao3Parser.ts](../src/core/text/ao3Parser.ts) | 章标题、正文、引用和转场分别放在哪里？ |
| 行内格式 | [inlineMarkdown.ts](../src/core/text/inlineMarkdown.ts) | 加粗从第一页延续到第二页时，闭合星号如何参与解析？ |
| 编辑与撤销 | [ParagraphEditor.tsx](../src/ui/book/ParagraphEditor.tsx)、[usePressStore.ts](../src/app/usePressStore.ts) | Zustand 保存当前书稿，Immer 生成更新后的状态。撤销替换全书要恢复哪些字段？ |
| 本地持久化 | [db.ts](../src/infra/db.ts)、[projectWrites.ts](../src/infra/projectWrites.ts) | Dexie 如何把书目与章节放进同一个 IndexedDB 事务？两个标签页怎样避免互相覆盖？ |
| 备份与恢复 | [backup.ts](../src/infra/backup.ts)、[sanitize.ts](../src/core/schema/sanitize.ts) | 新增字段应该如何通过 Zod 解析和重新加载？ |
| 排版 | [gridCalculator.ts](../src/core/grid/gridCalculator.ts)、[useBookPagination.ts](../src/ui/book/useBookPagination.ts) | 纸张毫米、字号 pt 和浏览器像素如何换算？ |
| 印刷 | [generator.ts](../src/core/typst/generator.ts)、[typstCompiler.ts](../src/engine/typstCompiler.ts)、[PdfProofDialog.tsx](../src/ui/PdfProofDialog.tsx) | Typst WASM 如何生成 PDF？PDF.js 用哪个文件显示校样？ |

## 实验一　笔记、段落和页码

在「导入稿件 → 直接粘贴正文」中试用以下样稿。

```markdown
# 潮汐表

## 01 港口

清晨的**海面**平静。[^7]

> 今日停航。

---

==下午==，帆船*归来*。

[^7]: 根据当日观测记录整理。
```

一级标题写入章节元数据。二级标题生成 section，引用生成 letter，分隔线生成 scene-break。正文保留 Markdown 原文，脚注定义附在引用它的块上。字数统计排除标题、标记和脚注正文。

把第一段复制到足够跨页，再点击续页。编辑框显示完整段落，光标按原文偏移定位。修改字号会改变分页位置。段落 ID 保持不变，因此草稿可按书、章和段落 ID 查找。JavaScript 的字符串下标按 UTF-16 编码单元计数，分页计算先遍历码点，再转换为字符串下标，避免从代理对中间切开汉字。

**笔记软件中的对应概念**包括文档 ID、块 ID、行内样式范围、选区和编辑历史。书籍排版还需要根据纸张、装订和字体重新计算页码。需要保存批注位置时，可记录块 ID 和原文偏移，并在文本修改时更新偏移。

## 实验二　连载导入

打开同一部 AO3 作品的 Download，选择 HTML 或 EPUB。下载文件包含本次导出时的章节。多部作品组成的 Series 需要分别下载。直接使用 [HTML 样稿](../scripts/fixtures/ao3-serial.html) 也能完成实验。

1. 在测试书稿中替换全书，检查书名“潮汐表”、作者林舟、第二章署名叶青。
2. 切换 AO3 模板，在版心设置切换元数据扉页和小说缩进。检查章前、章末与全书注释的位置。
3. 刷新后再看书名和署名。解析器能提取一个值、状态中保存了这个值、刷新后仍能读取这个值，分别涉及三个模块。
4. 导入更新后的整部连载时，替换会覆盖本地章节，追加会再次添加旧章。当前没有按 AO3 章节 ID 自动合并修订的功能。

## 实验三　核对印刷结果

编辑画布用 DOM 预测当前版面。Typst 独立完成字体选择、断行、分页和脚注排布。「精确预览」按当前页号打开 PDF，相同页号上的正文起点可能有差异。检查特定段落时，在原生阅读器中搜索其文字。校样与下载共用同一份 PDF。修改书稿后重新生成校样，普通书稿的印刷规格将按新 PDF 页数计算。

工程备份 ZIP 包含书架数据和素材，可用于恢复。Typst 源码 ZIP 包含 main.typ 和图片，适合继续修改排版源码。下载的 PDF 固定本次排版结果。

## 复现实验

```sh
npm ci
npm test
npm run build
python -m pip install -r scripts/requirements-e2e.txt
python -m playwright install chromium
npm run dev -- --host 127.0.0.1 --port 5187 --strictPort
```

在另一个终端运行以下命令。稿件测试需要 Vite 开发服务提供源码模块。

```sh
python scripts/test_manuscript.py
PRESSROOM_BROWSER=chromium PRESSROOM_TEST_PDF=1 npm run test:e2e
```

对生产构建验证时，停止开发服务，用 `npm run preview -- --host 127.0.0.1 --port 5187 --strictPort` 提供构建产物，再运行第二条命令。问题记录见[开发日志](bug-fixes.md)。
