# PressRoom 使用场景、功能与代码索引

| 场景 | 现在的流程 | 验收重点或缺口 |
| --- | --- | --- |
| 个人作者把成稿排成书 | 建书，上传 TXT、Markdown、DOCX 或粘贴正文，预览拆章，追加或替换稿件 | 按最终输入导入。Word 导出的硬折行默认接回成段（诗歌可关）；替换全部篇章前有二次确认 |
| 编辑整理合志 | 本地管理多本书，为每章设置作者。通过目录新建、重命名、排序、删除和定位 | 章名同步到画布和目录。修改署名、编号和顺序后核对目录与导出。删章有确认，删完可用 Ctrl/Cmd+Z 找回 |
| 估算稿件篇幅 | 导入预览、目录分章统计、画布全书统计 | 正文和书信中的汉字逐字计数，其他连续字母和数字按组计数。排除标题、标点和脚注引用标记。编辑提交后更新 |
| 做小说、杂志和小刊物 | 四套版式，A5、B6、A6、B5、自定义开本，装订、单栏或双栏、版心、页眉页脚、目录和文字角色 | 长标题、脚注和双栏正文需核对预览与 PDF 是否同页，以及有没有溢出 |
| 制作折页 | 2–6 个等宽折面，A4 或 A3 横纸，也可自定义。按阅读顺序展开、跳转和导出 | 检查实际尺寸、折面位置及出血。卷折补偿和印厂正反面拼版超出当前实现 |
| 校样和直接编辑 | 对页、单页放大、方向键、目录跳转。预览、改文字、调间距、调装饰四档 | 相邻桌面对页有纸页过渡。跳组、单页、折页和窄屏使用短过渡。切版式和重排直接更新。减少动态效果时仅淡入 |
| 加装饰并套用模板 | 管理装饰图的位置、大小、透明度、图层和页面范围，保存、收藏、局部套用和分享模板 | 目录可标记间章或后记，导出按章节类型应用装饰。模板分享只携带版式数据 |
| 校对与印前检查 | 检查标点、空白、订口、版心及装饰位置，可以定位问题、修正部分规则 | 校对后检查页码和问题定位。批量修复可撤销。印刷交付仍需核对具体印厂要求 |
| 交付与继续编辑 | 「PDF 校样与导出」先展示 Typst 生成的成品，再下载同一份 PDF。可另存带装饰资源的 Typst 源码 | 编辑画布由浏览器独立分页，确认印刷效果时以 PDF 校样为准。跨设备迁移使用工程备份，印厂指定单黑输出仍待补充 |
| 误删、崩溃或换电脑 | 删书进回收站，顶栏显示保存状态，书架可导出与恢复工程备份 | 备份包含书稿、回收站、模板、装饰图和本地字体。恢复使用单个事务。旧标签页检测到版本变化时停止写盘，未保存的正文仍可导出备份 |

## NovelPress 对比

对照 MoranaMaze/NovelPress 的公开功能。 [项目 README](https://github.com/MoranaMaze/NovelPress#readme)

| 用户任务 | NovelPress 提供的能力 | PressRoom 当前情况 |
| --- | --- | --- |
| 导入现成电子书和网页 | EPUB、HTML、TXT、粘贴 | TXT、Markdown、DOCX、粘贴 |
| 整理章节 | 章后插入、编辑正文的分章标记后重新识别、双击预览章标题改名 | 新建、拖动排序、删除、目录中改当前章标题、独立署名和分章字数 |
| 连续审版 | 25%–200% 缩放，滚动时自动高亮当前章 | 单页最大 540px，有翻页、目录跳转、检查问题定位 |
| 细调目录和页码 | 目录缩进、页码起始值 | 样式化目录、奇偶页眉、页码格式和位置 |
| 交付纯文字印刷内页 | PDF 加字体包，项目声明文字统一为 K100 | PDF 加可独立编译的 Typst 源码包，可设文字颜色。字体清单、打包和指定单黑输出有待验证或补充 |
| 多轮改稿、合志和小刊物 | README 描述纯文字工作流，刷新会清空当前排版 | 本地书架、作者署名、各页型装饰、模板复用、字数与等宽折页 |

合志与小刊物的首要需求是预览和交付一致。优先验收长稿分页、装饰范围、字体、PDF 尺寸和出血，再完善工程备份与交付清单。若目标是覆盖已有电子书的纯文字小说作者，EPUB、HTML 导入的价值更高。连续滚动和缩放主要减少长稿审读的操作次数。

## 源码入口

在本机 Edge 中，使用同一份 108,000 字符的中文单段稿，旧、新分页算法各交替测量三次。从确认替换稿件到成品预览显示新章标题，耗时中位数由 6.42 秒降至 0.77 秒。设置 `PRESSROOM_BENCHMARK=1` 后运行 `npm run test:e2e` 可重测当前版本。

| 职责 | 模块 |
| --- | --- |
| 页面和面板协调 | src/App.tsx |
| 本地书架、章节和工程状态 | src/app/usePressStore.ts、src/infra/db.ts、src/ui/BookshelfDrawer.tsx、src/ui/ChapterDetails.tsx |
| 数据校验与注入防护（zod） | src/core/schema/sanitize.ts、src/core/__tests__/sanitize.test.ts |
| 工程备份、版本校验与恢复 | src/infra/backup.ts、src/infra/projectWrites.ts、src/ui/BookshelfDrawer.tsx |
| 不可逆操作的确认弹层 | src/ui/ConfirmDialog.tsx |
| 稿件导入、拆章、校对和统计 | src/ui/ImportModal.tsx、src/infra/parsers.ts、src/core/text/textCleaner.ts、src/core/text/wordCount.ts |
| 开本与页组映射 | src/core/grid/gridCalculator.ts、src/core/grid/pageViews.ts |
| 浏览器分页、纸张辅助线、预览文字 | src/ui/book/useBookPagination.ts、src/ui/book/PageGuides.tsx、src/ui/book/previewText.ts |
| 翻页、过渡与画布 | src/ui/book/usePageTurn.ts、src/ui/motion.ts、src/ui/BookSpreadCanvas.tsx |
| 样式、角色和模板 | src/core/schema/types.ts、src/core/style/presets.ts、src/ui/TemplateVaultModal.tsx |
| Typst、WASM 编译、下载和打包 | src/core/typst/generator.ts、src/engine/typstCompiler.ts、src/infra/exporters.ts |
| 验收 | `npm test` 运行 29 个核心用例（分页、标点、Typst 转义、数据归一）。`npm run test:e2e` 用 Chromium 验证用户流程，依赖见 scripts/requirements-e2e.txt。`.github/workflows/ci.yml` 在每次 push 跑 typecheck + test + build |

画布仍集中管理段落编辑、光标恢复、装饰拖拽和间距调整。后续可分别提取文字编辑和装饰交互。App 的目录、印前检查和版面设置仍可拆成独立面板。
