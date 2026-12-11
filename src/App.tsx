import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Download,
  FileArchive,
  FileUp,
  Layers,
  LayoutGrid,
  Sparkles,
  Users,
} from 'lucide-react';
import { usePressStore } from './app/usePressStore';
import { calculateGridMetrics, estimateSpineMm } from './core/grid/gridCalculator';
import {
  BUILTIN_FONTS,
  PAGE_MASTER_META,
  getChapterLinkedMasterClasses,
  matchesPageScope,
} from './core/style/presets';
import type {
  AlignMode,
  BindingType,
  CanvasEditMode,
  HeaderLineStyle,
  PageMasterClass,
  TextRoleId,
} from './core/schema/types';
import { inspectBlocksGB15834 } from './core/text/textCleaner';
import { generateTypstSource } from './core/typst/generator';
import { compileTypstToPdf, registerLocalFontBuffer } from './engine/typstCompiler';
import { exportTypstProjectZip, triggerBlobDownload } from './infra/exporters';
import { parseManuscriptFiles } from './infra/parsers';
import { BookshelfDrawer } from './ui/BookshelfDrawer';
import { TemplateVaultModal } from './ui/TemplateVaultModal';

const ROLE_LABELS: Record<TextRoleId, string> = {
  chapterNum: '章编号',
  chapterTitle: '章主标题',
  chapterAuthor: '合志作者',
  sectionNum: '小节号',
  sectionTitle: '小节标题',
  body: '正文',
  bodyStrong: '加粗词',
  quote: '引文/书信',
  footnote: '页底脚注',
  header: '页眉',
  pageNum: '页码',
};

const EDIT_MODES: Array<{ id: CanvasEditMode; label: string; hint: string }> = [
  { id: 'preview', label: '纯预览', hint: '只读审版，防误触' },
  { id: 'text', label: '改文字', hint: '仅正文块可编辑，装饰已锁定' },
  { id: 'spacing', label: '调间距', hint: '专注调整版心与段/转场间距' },
  { id: 'decor', label: '调装饰', hint: '正文层穿透，水印也能直接拖' },
];

export default function App() {
  const store = usePressStore();
  const {
    books,
    activeBookId,
    blocksMap,
    mode,
    showGuides,
    activeChapterId,
    customFonts,
    missingFontNotices,
  } = store;

  const [shelfOpen, setShelfOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [inspTab, setInspTab] = useState<'layout' | 'roles' | 'chrome' | 'decor'>('layout');
  const [activeRole, setActiveRole] = useState<TextRoleId>('body');
  const [toast, setToast] = useState('');
  const [compilingPdf, setCompilingPdf] = useState(false);
  const [decorUploadPreview, setDecorUploadPreview] = useState<Record<string, string>>({});

  useEffect(() => {
    void store.hydrate();
  }, []);

  useEffect(() => {
    document.body.dataset.mode = mode;
  }, [mode]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? books[0],
    [books, activeBookId],
  );

  const activeChapter = activeBook.chapters[activeChapterId] ?? activeBook.chapters[activeBook.chapterOrder[0]];
  const activeBlocks = blocksMap[activeChapter?.id ?? ''] ?? [];
  const grid = useMemo(() => calculateGridMetrics(activeBook.style), [activeBook.style]);
  const issues = useMemo(() => inspectBlocksGB15834(activeBlocks), [activeBlocks]);
  const allFonts = useMemo(() => [...BUILTIN_FONTS, ...customFonts], [customFonts]);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const parsed = await parseManuscriptFiles(files);
      await store.importChapters(parsed, false);
      notify(`成功导入 ${parsed.length} 篇章节`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '导入失败');
    }
  };

  const handleUploadLocalFont = async (file?: File) => {
    if (!file) return;
    const buf = await file.arrayBuffer();
    await registerLocalFontBuffer(buf);
    const fontName = file.name.replace(/\.(ttf|otf|woff2)$/i, '');
    const id = `local-${Date.now()}`;
    store.addLocalFont({
      id,
      displayName: `${fontName}（本地）`,
      typstFamily: fontName,
      cssClass: 'font-serif-sc',
      pool: 'user-uploaded',
      note: '仅本机渲染',
      sample: '本地自定义字体已挂载',
    });
    store.updateRole(activeRole, { fontId: id });
    notify(`已挂载本地字体：${fontName}`);
  };

  const handleUploadDecorImage = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = String(e.target?.result ?? '');
      const assetId = `img-${Date.now()}`;
      setDecorUploadPreview((prev) => ({ ...prev, [assetId]: dataUrl }));
      store.addDecorLayer({
        id: `decor-${Date.now()}`,
        name: file.name,
        assetId,
        visible: true,
        locked: false,
        zLayer: 'overlay',
        zIndex: activeBook.decorLayers.length + 1,
        xPct: 68,
        yPct: 12,
        sizeMm: 26,
        rotationDeg: 0,
        opacity: 0.78,
        scope: { masterClasses: ['chapter-opener'] },
      });
      store.setMode('decor');
      notify(`已添加装饰图：${file.name}`);
    };
    reader.readAsDataURL(file);
  };

  const handleExportPdf = async () => {
    setCompilingPdf(true);
    try {
      const typSource = generateTypstSource(activeBook, blocksMap, { includeBleed: true });
      const pdfBytes = await compileTypstToPdf(typSource);
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      triggerBlobDownload(new Blob([copy], { type: 'application/pdf' }), `${activeBook.meta.title || 'book'}-print.pdf`);
      notify('已由浏览器本地 Typst WASM 导出送印 PDF');
    } catch (err) {
      notify(`PDF 编译失败（可先导出 .typ 源码包）：${err instanceof Error ? err.message : ''}`);
    } finally {
      setCompilingPdf(false);
    }
  };

  const handleExportTypZip = async () => {
    await exportTypstProjectZip(activeBook, blocksMap, true);
    notify('已导出完整 .typ 源码包');
  };

  const activeDecor = activeBook.decorLayers[0];
  const activeRoleToken = activeBook.style.roles[activeRole];
  const bodyFontMeta = allFonts.find((f) => f.id === activeBook.style.roles.body.fontId);
  const titleFontMeta = allFonts.find((f) => f.id === activeBook.style.roles.chapterTitle.fontId);

  const toggleDecorMasterClass = (mc: PageMasterClass) => {
    if (!activeDecor) return;
    const exists = activeDecor.scope.masterClasses.includes(mc);
    const next = exists
      ? activeDecor.scope.masterClasses.filter((x) => x !== mc)
      : [...activeDecor.scope.masterClasses, mc];
    store.updateDecorLayer(activeDecor.id, {
      scope: { ...activeDecor.scope, masterClasses: next },
    });
  };

  const totalWords = activeBook.chapterOrder.reduce(
    (sum, id) => sum + (activeBook.chapters[id]?.wordCount ?? 0),
    0,
  );
  const estPages = Math.max(4, Math.ceil(totalWords / Math.max(200, grid.charsPerLine * grid.linesPerPage * 0.72)) + 2);
  const estSpine = estimateSpineMm(estPages, activeBook.style.paper.paperType, activeBook.style.paper.paperWeightGsm);

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f3ef] text-[#1c1b19]">
      {/* 极简顶栏 */}
      <header className="h-12 bg-white border-b border-stone-200 px-4 flex items-center justify-between gap-3 sticky top-0 z-40">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setShelfOpen(true)}
            className="px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 text-xs font-medium flex items-center gap-1.5 shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>书架 ({books.length})</span>
          </button>

          <span className="font-serif-sc font-semibold text-sm truncate max-w-[180px]">
            {activeBook.meta.title}
          </span>

          <button
            onClick={() => store.toggleAnthology(!activeBook.isAnthology)}
            className={`text-xs px-2 py-0.5 rounded-full border transition flex items-center gap-1 ${
              activeBook.isAnthology
                ? 'bg-violet-50 border-violet-300 text-violet-700 font-medium'
                : 'border-stone-200 text-stone-500 hover:text-stone-900'
            }`}
          >
            <Users className="w-3 h-3" />
            <span>{activeBook.isAnthology ? '合志模式' : '个人志'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <label className="px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 cursor-pointer flex items-center gap-1.5">
            <FileUp className="w-3.5 h-3.5" />
            <span>导入稿件</span>
            <input
              type="file"
              multiple
              accept=".md,.markdown,.txt,.docx"
              className="hidden"
              onChange={(e) => void handleImportFiles(e.target.files)}
            />
          </label>

          <button
            onClick={() => setVaultOpen(true)}
            className="px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>模板库</span>
          </button>

          <button
            onClick={() => store.toggleGuides()}
            className={`px-2.5 py-1 rounded-md border transition flex items-center gap-1 ${
              showGuides ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-200 hover:bg-stone-100'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>出血框</span>
          </button>

          <button
            onClick={() => void handleExportTypZip()}
            className="px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 flex items-center gap-1"
          >
            <FileArchive className="w-3.5 h-3.5" />
            <span>.typ</span>
          </button>

          <button
            onClick={() => void handleExportPdf()}
            disabled={compilingPdf}
            className="px-3 py-1 rounded-md bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-50 font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{compilingPdf ? '编译中...' : '导出 PDF'}</span>
          </button>
        </div>
      </header>

      {/* 缺失字体自动回退提示条 */}
      {missingFontNotices.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              检测到缺失字体：
              {missingFontNotices.map((m) => `「${m.requestedFontId}」`).join('、')}
              ，已安全回退为「思源宋体 SC」。你可在右侧「文字」栏挂载本地 .ttf/.otf 字体恢复。
            </span>
          </div>
          <button
            onClick={() => store.dismissMissingFonts()}
            className="underline text-amber-700 hover:text-amber-950 shrink-0"
          >
            知道了
          </button>
        </div>
      )}

      {/* 三栏工作台 */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* 左栏：目录树 × 页面类型彩色联动 + GB/T 15834 体检 */}
        <aside className="w-full lg:w-60 bg-white border-b lg:border-b-0 lg:border-r border-stone-200 p-3.5 flex flex-col gap-4 shrink-0">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-stone-500">目录与页面色标联动</span>
              <span className="text-[11px] font-mono text-stone-400">约 {estPages}p</span>
            </div>
            <div className="space-y-1 text-xs">
              {activeBook.chapterOrder.map((chId) => {
                const ch = activeBook.chapters[chId];
                if (!ch) return null;
                const active = ch.id === activeChapter?.id;
                const linkedClasses = getChapterLinkedMasterClasses(ch, activeBook.decorLayers);
                return (
                  <button
                    key={ch.id}
                    onClick={() => store.setActiveChapter(ch.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-md transition flex items-center justify-between gap-2 ${
                      active ? 'bg-stone-100 font-medium text-stone-900' : 'hover:bg-stone-50 text-stone-600'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{ch.title}</div>
                      {activeBook.isAnthology && (
                        <div className="text-[10px] text-stone-400 truncate">文 / {ch.author || '未署名'}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {linkedClasses.map((mc) => (
                        <span
                          key={mc}
                          title={`已应用装饰/母版：${PAGE_MASTER_META[mc].label}`}
                          className={`w-2 h-2 rounded-full ${PAGE_MASTER_META[mc].dotClass}`}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 当前章合志作者快捷编辑 */}
          {activeBook.isAnthology && activeChapter && (
            <div className="p-2.5 rounded-lg bg-violet-50/70 border border-violet-200 text-xs space-y-1.5">
              <span className="font-medium text-violet-900 block">本篇合志作者署名</span>
              <input
                type="text"
                value={activeChapter.author ?? ''}
                onChange={(e) => store.updateChapterMeta(activeChapter.id, { author: e.target.value })}
                placeholder="输入本篇作者..."
                className="w-full px-2 py-1 rounded border border-violet-200 bg-white text-xs"
              />
            </div>
          )}

          {/* 印前与国标体检摘要 */}
          <div className="mt-auto pt-3 border-t border-stone-200 space-y-2 text-xs">
            <div className="font-semibold text-stone-500">实时印前与国标体检</div>
            <div className="space-y-1.5">
              {grid.insideUnsafe && (
                <div className="p-2 rounded bg-red-50 border border-red-200 text-red-700">
                  🔴 订口 {activeBook.style.margins.insideMm}mm 低于装订安全线（≥{grid.minInsideMm}mm）
                </div>
              )}
              {issues.length > 0 ? (
                <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-800">
                  🟡 本章检出 {issues.length} 处 GB/T 15834 标点或空白建议
                </div>
              ) : (
                <div className="p-2 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                  🟢 本章国标标点与空白一致
                </div>
              )}
              <div className="text-[11px] font-mono text-stone-500 flex justify-between pt-1">
                <span>参考书脊</span>
                <span>{estSpine.toFixed(1)} mm</span>
              </div>
            </div>
          </div>
        </aside>

        {/* 中央画布：4 档互斥模式 + 物理比例预览页 */}
        <main className="flex-1 flex flex-col items-center justify-center p-5 min-w-0 overflow-auto">
          <div className="mb-4 flex flex-wrap items-center justify-center gap-2.5">
            <div className="flex items-center gap-0.5 p-1 rounded-full bg-white border border-stone-200 shadow-xs text-xs">
              {EDIT_MODES.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    store.setMode(m.id);
                    if (m.id === 'decor') setInspTab('decor');
                  }}
                  className={`px-3 py-1 rounded-full transition ${
                    mode === m.id ? 'bg-stone-900 text-white font-medium' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-stone-500">
              {EDIT_MODES.find((m) => m.id === mode)?.hint}
            </span>
          </div>

          {/* 实体双页预览舞台 */}
          <div className="w-full max-w-[820px] grid grid-cols-1 md:grid-cols-2 book-spread rounded-[2px] overflow-hidden">
            {/* 左页：目录实时联动页 */}
            <div
              className="page-left relative aspect-[154/216] overflow-hidden"
              style={{ background: activeBook.style.paper.paperBgPreview }}
            >
              <div className="page-inner relative z-10 h-full p-10 flex flex-col justify-between">
                <div>
                  <div
                    className={`mb-7 ${titleFontMeta?.cssClass ?? 'font-serif-sc'}`}
                    style={{
                      textAlign: activeBook.style.toc.style === 'modern-serif' ? 'left' : 'center',
                      color: activeBook.style.typography.accentColor,
                      fontSize: activeBook.style.toc.style === 'modern-serif' ? '26px' : '16px',
                      fontStyle: activeBook.style.toc.style === 'modern-serif' ? 'italic' : 'normal',
                      fontWeight: 600,
                    }}
                  >
                    {activeBook.style.toc.title}
                  </div>
                  <div className="space-y-3 text-xs font-serif-sc text-stone-800">
                    {activeBook.chapterOrder.map((id, i) => {
                      const c = activeBook.chapters[id];
                      if (!c) return null;
                      return (
                        <div key={id} className="flex items-baseline gap-2">
                          <span style={{ color: activeBook.style.typography.accentColor }} className="font-mono text-[11px]">
                            {String(i + 1).padStart(2, '0')}
                          </span>
                          <span>{c.title}</span>
                          {activeBook.isAnthology && c.author && (
                            <span className="text-[10px] text-stone-400">· {c.author}</span>
                          )}
                          <span className="flex-1 border-b border-dotted border-stone-300" />
                          <span className="font-mono text-[11px] text-stone-500">{3 + i * 2}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="text-[10px] text-stone-400 text-center">
                  {grid.trimWidthMm}×{grid.trimHeightMm}mm (+{grid.bleedMm}mm固定出血) · 版心 {grid.typeBoxWidthMm}mm · 约 {grid.charsPerLine} 字/行
                </div>
              </div>

              {showGuides && (
                <>
                  <div className="absolute inset-0 border border-red-400/60 pointer-events-none z-30" />
                  <div className="absolute inset-[2%] border border-dashed border-red-500/70 pointer-events-none z-30" />
                </>
              )}
            </div>

            {/* 右页：当前章实时排印页 */}
            <div
              className="page-right relative aspect-[154/216] overflow-hidden"
              style={{ background: activeBook.style.paper.paperBgPreview }}
            >
              <div
                className="page-inner relative z-10 h-full flex flex-col justify-between"
                style={{
                  paddingTop: `${(activeBook.style.margins.topMm / grid.sheetHeightMm) * 100}%`,
                  paddingBottom: `${(activeBook.style.margins.bottomMm / grid.sheetHeightMm) * 100}%`,
                  paddingLeft: `${(activeBook.style.margins.insideMm / grid.sheetWidthMm) * 100}%`,
                  paddingRight: `${(activeBook.style.margins.outsideMm / grid.sheetWidthMm) * 100}%`,
                }}
              >
                <div className="overflow-hidden">
                  {activeChapter && (
                    <div
                      className="mb-4"
                      style={{ textAlign: activeBook.style.roles.chapterTitle.align === 'justify' ? 'left' : activeBook.style.roles.chapterTitle.align }}
                    >
                      <div
                        style={{
                          fontSize: `${activeBook.style.roles.chapterNum.fontSizePt}px`,
                          color: activeBook.style.roles.chapterNum.color,
                        }}
                      >
                        {activeChapter.number}
                      </div>
                      <div
                        className={titleFontMeta?.cssClass ?? 'font-serif-sc'}
                        style={{
                          fontSize: `${activeBook.style.roles.chapterTitle.fontSizePt * 1.1}px`,
                          fontWeight: activeBook.style.roles.chapterTitle.fontWeight,
                          color: activeBook.style.roles.chapterTitle.color,
                        }}
                      >
                        {activeChapter.title}
                      </div>
                      {activeBook.isAnthology && activeChapter.author && (
                        <div
                          className="mt-1"
                          style={{
                            fontSize: `${activeBook.style.roles.chapterAuthor.fontSizePt}px`,
                            color: activeBook.style.roles.chapterAuthor.color,
                          }}
                        >
                          文 / {activeChapter.author}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-0">
                    {activeBlocks.map((blk, idx) => {
                      if (blk.type === 'scene-break') {
                        return (
                          <div
                            key={blk.id}
                            className="text-center select-none"
                            style={{
                              padding: `${activeBook.style.typography.sceneBreakGapPt * 0.55}px 0`,
                              color: activeBook.style.typography.accentColor,
                            }}
                          >
                            {activeBook.style.typography.sceneBreakSymbol || '\u00A0'}
                          </div>
                        );
                      }
                      if (blk.type === 'section') {
                        return (
                          <div key={blk.id} className="mb-2 flex items-baseline gap-2">
                            <span
                              style={{
                                fontSize: `${activeBook.style.roles.sectionNum.fontSizePt}px`,
                                color: activeBook.style.roles.sectionNum.color,
                                fontWeight: activeBook.style.roles.sectionNum.fontWeight,
                              }}
                            >
                              {blk.number}
                            </span>
                            <span
                              style={{
                                fontSize: `${activeBook.style.roles.sectionTitle.fontSizePt}px`,
                                color: activeBook.style.roles.sectionTitle.color,
                                fontWeight: activeBook.style.roles.sectionTitle.fontWeight,
                              }}
                            >
                              {blk.title}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <p
                          key={blk.id}
                          contentEditable={mode === 'text'}
                          suppressContentEditableWarning
                          onBlur={(e) => {
                            if (mode !== 'text') return;
                            const next = activeBlocks.map((b, i) =>
                              i === idx ? { ...b, raw: e.currentTarget.textContent ?? '' } : b,
                            );
                            store.setChapterBlocks(activeChapter.id, next);
                          }}
                          className={`prose-cn ${bodyFontMeta?.cssClass ?? 'font-serif-sc'}`}
                          style={{
                            fontSize: `${activeBook.style.roles.body.fontSizePt * 1.15}px`,
                            lineHeight: activeBook.style.typography.leadingRatio,
                            textIndent: `${activeBook.style.typography.firstLineIndentEm}em`,
                            marginBottom: `${activeBook.style.typography.paragraphGapPt * 0.6}px`,
                            color: activeBook.style.roles.body.color,
                            fontWeight: activeBook.style.roles.body.fontWeight,
                          }}
                        >
                          {blk.raw}
                        </p>
                      );
                    })}
                  </div>
                </div>

                {activeBook.style.headerFooter.showPageNum && (
                  <div
                    className="font-mono text-[10px] text-stone-500"
                    style={{
                      textAlign:
                        activeBook.style.headerFooter.pageNumPos === 'center'
                          ? 'center'
                          : activeBook.style.headerFooter.pageNumPos === 'inside'
                            ? 'left'
                            : 'right',
                    }}
                  >
                    3
                  </div>
                )}
              </div>

              {/* 命中「章首页」页面类型筛选的装饰图层 */}
              {activeBook.decorLayers
                .filter(
                  (layer) =>
                    layer.visible &&
                    matchesPageScope(layer.scope, {
                      pageNumber: 3,
                      masterClass: 'chapter-opener',
                      chapterId: activeChapter?.id,
                      chapterTags: activeChapter?.tags,
                    }),
                )
                .map((layer) => (
                  <div
                    key={layer.id}
                    className={`decor-node absolute ${layer.zLayer === 'underlay' ? 'z-0' : 'z-20'} ${
                      mode === 'decor' ? 'outline-1 outline-dashed outline-violet-500 cursor-grab' : ''
                    }`}
                    style={{
                      left: `${layer.xPct}%`,
                      top: `${layer.yPct}%`,
                      opacity: layer.opacity,
                      transform: `rotate(${layer.rotationDeg}deg)`,
                    }}
                  >
                    {decorUploadPreview[layer.assetId] ? (
                      <img
                        src={decorUploadPreview[layer.assetId]}
                        alt={layer.name}
                        style={{ width: `${layer.sizeMm * 2.3}px` }}
                      />
                    ) : layer.assetId === 'builtin:route-badge' ? (
                      <div
                        className="px-2 py-0.5 border text-[10px] font-en-serif tracking-widest bg-[#FAF9F6]/80"
                        style={{
                          color: activeBook.style.typography.accentColor,
                          borderColor: activeBook.style.typography.accentColor,
                        }}
                      >
                        STA.01
                      </div>
                    ) : (
                      <svg width={layer.sizeMm * 2.2} height={layer.sizeMm * 2.2} viewBox="0 0 48 48" fill="none">
                        <path
                          d="M4 24C14 24 24 14 24 4C24 14 34 24 44 24C34 24 24 34 24 44C24 34 14 24 4 24Z"
                          stroke={activeBook.style.typography.accentColor}
                          strokeWidth="1"
                        />
                      </svg>
                    )}
                  </div>
                ))}

              {showGuides && (
                <>
                  <div className="absolute inset-0 border border-red-400/60 pointer-events-none z-30" />
                  <div className="absolute inset-[2%] border border-dashed border-red-500/70 pointer-events-none z-30" />
                </>
              )}
            </div>
          </div>
        </main>

        {/* 右栏：全参数微调检查器（正文与版心严格单源联动） */}
        <aside className="w-full lg:w-[316px] bg-white border-t lg:border-t-0 lg:border-l border-stone-200 p-4 flex flex-col gap-3.5 shrink-0 overflow-y-auto text-xs">
          <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-stone-100">
            {([
              ['layout', '版心'],
              ['roles', '文字角色'],
              ['chrome', '眉脚转场'],
              ['decor', '装饰筛选'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setInspTab(k)}
                className={`py-1.5 rounded-md transition ${
                  inspTab === k ? 'bg-white text-stone-900 font-medium shadow-xs' : 'text-stone-500'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {inspTab === 'layout' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-stone-500">装订方式</span>
                <select
                  value={activeBook.style.paper.binding}
                  onChange={(e) =>
                    store.updateStyle((s) => {
                      s.paper.binding = e.target.value as BindingType;
                    })
                  }
                  className="px-2 py-1 rounded border border-stone-200 bg-stone-50"
                >
                  <option value="perfect">胶装 (订口≥23mm)</option>
                  <option value="smyth-sewn">锁线 (订口≥22mm)</option>
                  <option value="saddle-stitch">骑马钉 (订口≥19mm)</option>
                </select>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-500">正文字号（与「文字角色·正文」单源联动）</span>
                  <span className="font-mono">{activeBook.style.roles.body.fontSizePt.toFixed(2)} pt</span>
                </div>
                <input
                  type="range"
                  min={7}
                  max={12}
                  step={0.25}
                  value={activeBook.style.roles.body.fontSizePt}
                  onChange={(e) => store.updateRole('body', { fontSizePt: Number(e.target.value) })}
                  className="w-full accent-stone-900"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-500">订口内边距</span>
                  <span className="font-mono">{activeBook.style.margins.insideMm} mm</span>
                </div>
                <input
                  type="range"
                  min={16}
                  max={32}
                  value={activeBook.style.margins.insideMm}
                  onChange={(e) =>
                    store.updateStyle((s) => {
                      s.margins.insideMm = Number(e.target.value);
                    })
                  }
                  className="w-full accent-stone-900"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-500">切口外边距</span>
                  <span className="font-mono">{activeBook.style.margins.outsideMm} mm</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={32}
                  value={activeBook.style.margins.outsideMm}
                  onChange={(e) =>
                    store.updateStyle((s) => {
                      s.margins.outsideMm = Number(e.target.value);
                    })
                  }
                  className="w-full accent-stone-900"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-500">行距倍数</span>
                  <span className="font-mono">{activeBook.style.typography.leadingRatio.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={2.2}
                  step={0.05}
                  value={activeBook.style.typography.leadingRatio}
                  onChange={(e) =>
                    store.updateStyle((s) => {
                      s.typography.leadingRatio = Number(e.target.value);
                    })
                  }
                  className="w-full accent-stone-900"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-500">段间距</span>
                  <span className="font-mono">{activeBook.style.typography.paragraphGapPt} pt</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={18}
                  value={activeBook.style.typography.paragraphGapPt}
                  onChange={(e) =>
                    store.updateStyle((s) => {
                      s.typography.paragraphGapPt = Number(e.target.value);
                    })
                  }
                  className="w-full accent-stone-900"
                />
              </div>
            </div>
          )}

          {inspTab === 'roles' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(ROLE_LABELS) as TextRoleId[]).map((rId) => (
                  <button
                    key={rId}
                    onClick={() => setActiveRole(rId)}
                    className={`px-2 py-1 rounded-full border transition ${
                      activeRole === rId
                        ? 'bg-stone-900 text-white border-transparent'
                        : 'border-stone-200 text-stone-600 hover:border-stone-400'
                    }`}
                  >
                    {ROLE_LABELS[rId]}
                  </button>
                ))}
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-500">「{ROLE_LABELS[activeRole]}」字号</span>
                  <span className="font-mono">{activeRoleToken.fontSizePt.toFixed(2)} pt</span>
                </div>
                <input
                  type="range"
                  min={6.5}
                  max={24}
                  step={0.25}
                  value={activeRoleToken.fontSizePt}
                  onChange={(e) => store.updateRole(activeRole, { fontSizePt: Number(e.target.value) })}
                  className="w-full accent-stone-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={activeRoleToken.align}
                  onChange={(e) => store.updateRole(activeRole, { align: e.target.value as AlignMode })}
                  className="px-2 py-1.5 rounded border border-stone-200 bg-stone-50"
                >
                  <option value="left">左对齐</option>
                  <option value="center">居中</option>
                  <option value="right">右对齐</option>
                  <option value="justify">两端对齐</option>
                </select>
                <label className="flex items-center gap-2 px-2 py-1 rounded border border-stone-200 bg-stone-50 cursor-pointer">
                  <input
                    type="color"
                    value={activeRoleToken.color}
                    onChange={(e) => store.updateRole(activeRole, { color: e.target.value })}
                    className="w-4 h-4 bg-transparent border-0"
                  />
                  <span className="font-mono text-stone-500">{activeRoleToken.color}</span>
                </label>
              </div>

              <div className="space-y-1.5">
                {allFonts.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => store.updateRole(activeRole, { fontId: f.id })}
                    className={`w-full text-left px-2.5 py-2 rounded-md border transition ${
                      activeRoleToken.fontId === f.id
                        ? 'border-stone-900 bg-stone-50'
                        : 'border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    <div className="flex justify-between text-[11px] text-stone-500">
                      <span className="font-medium text-stone-900">{f.displayName}</span>
                      <span>{f.note}</span>
                    </div>
                    <div className={`${f.cssClass} text-xs truncate mt-0.5`}>{f.sample}</div>
                  </button>
                ))}
              </div>

              <label className="block w-full text-center py-1.5 rounded-md border border-dashed border-stone-300 hover:bg-stone-50 cursor-pointer text-stone-600">
                + 挂载本地 .ttf / .otf 字体（仅本地渲染）
                <input
                  type="file"
                  accept=".ttf,.otf,.woff2"
                  className="hidden"
                  onChange={(e) => void handleUploadLocalFont(e.target.files?.[0])}
                />
              </label>
            </div>
          )}

          {inspTab === 'chrome' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="text-stone-500 block">转场标识</span>
                <div className="flex flex-wrap gap-1.5">
                  {['○', '●', '·  ·  ·', '◇', '✦', '—', ''].map((sym) => (
                    <button
                      key={sym || 'blank'}
                      onClick={() =>
                        store.updateStyle((s) => {
                          s.typography.sceneBreakSymbol = sym;
                        })
                      }
                      className={`px-2 py-1 rounded border ${
                        activeBook.style.typography.sceneBreakSymbol === sym
                          ? 'bg-stone-900 text-white border-transparent'
                          : 'border-stone-200 text-stone-600'
                      }`}
                    >
                      {sym === '' ? '纯空行' : sym === '—' ? '横线' : sym}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-stone-500">页眉底线</span>
                <select
                  value={activeBook.style.headerFooter.headerLineStyle}
                  onChange={(e) =>
                    store.updateStyle((s) => {
                      s.headerFooter.headerLineStyle = e.target.value as HeaderLineStyle;
                    })
                  }
                  className="px-2 py-1 rounded border border-stone-200 bg-stone-50"
                >
                  <option value="solid">极细实线</option>
                  <option value="dashed">矢量虚线</option>
                  <option value="double">古典双线</option>
                  <option value="none">无底线</option>
                </select>
              </div>
            </div>
          )}

          {inspTab === 'decor' && (
            <div className="space-y-3.5">
              <label className="block p-3 rounded-lg border border-dashed border-stone-300 bg-stone-50 text-center cursor-pointer hover:bg-stone-100 transition">
                <div className="font-medium text-stone-800">导入本地 PNG / JPG / SVG 装饰图</div>
                <div className="text-[11px] text-stone-500 mt-0.5">支持透明底水印、印章与角花</div>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleUploadDecorImage(e.target.files?.[0])}
                />
              </label>

              {activeDecor && (
                <div className="p-3 rounded-lg border border-stone-200 space-y-3">
                  <div className="flex items-center justify-between font-medium">
                    <span className="flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" />
                      {activeDecor.name}
                    </span>
                    <input
                      type="checkbox"
                      checked={activeDecor.visible}
                      onChange={(e) => store.updateDecorLayer(activeDecor.id, { visible: e.target.checked })}
                      className="accent-stone-900"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-stone-500">透明度</span>
                      <span className="font-mono">{Math.round(activeDecor.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.01}
                      value={activeDecor.opacity}
                      onChange={(e) =>
                        store.updateDecorLayer(activeDecor.id, { opacity: Number(e.target.value) })
                      }
                      className="w-full accent-stone-900"
                    />
                  </div>

                  {/* 百页级页面类型筛选（实时联动左栏目录彩色圆点！） */}
                  <div className="space-y-1.5 pt-2 border-t border-stone-100">
                    <div className="text-stone-500 font-medium">应用到哪些页面类型（与目录色标联动）：</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(PAGE_MASTER_META) as PageMasterClass[]).map((mc) => {
                        const on = activeDecor.scope.masterClasses.includes(mc);
                        const meta = PAGE_MASTER_META[mc];
                        return (
                          <button
                            key={mc}
                            onClick={() => toggleDecorMasterClass(mc)}
                            className={`px-2 py-1 rounded-full border flex items-center gap-1.5 transition ${
                              on
                                ? 'border-stone-900 bg-stone-900 text-white font-medium'
                                : 'border-stone-200 text-stone-600 hover:border-stone-400'
                            }`}
                          >
                            <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                            <span>{meta.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {toast && (
            <div className="mt-auto p-2 rounded-md bg-stone-900 text-white text-center text-xs">{toast}</div>
          )}
        </aside>
      </div>

      <BookshelfDrawer open={shelfOpen} onClose={() => setShelfOpen(false)} />
      <TemplateVaultModal open={vaultOpen} onClose={() => setVaultOpen(false)} onNotify={notify} />
    </div>
  );
}
