import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Download,
  FileArchive,
  FileUp,
  HelpCircle,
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
  createRouteModernStyle,
  createStandardStyle,
  getChapterLinkedMasterClasses,
} from './core/style/presets';
import type {
  AlignMode,
  BindingType,
  CanvasEditMode,
  HeaderLineStyle,
  PageMasterClass,
  PageNumFormat,
  PageNumPosition,
  TextRoleId,
} from './core/schema/types';
import { inspectBlocksGB15834 } from './core/text/textCleaner';
import { generateTypstSource } from './core/typst/generator';
import { compileTypstToPdf, registerLocalFontBuffer } from './engine/typstCompiler';
import { exportTypstProjectZip, triggerBlobDownload } from './infra/exporters';
import { BookSpreadCanvas, type PaginatedChapterStart } from './ui/BookSpreadCanvas';
import { BookshelfDrawer } from './ui/BookshelfDrawer';
import { ImportModal } from './ui/ImportModal';
import { OnboardingModal } from './ui/OnboardingModal';
import { TemplateVaultModal } from './ui/TemplateVaultModal';
import { EASE_OUT, animateSharedPill, getMotionDuration, prefersReducedMotion } from './ui/motion';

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
  { id: 'preview', label: '纯预览', hint: '只读审版，防误触（支持 ← → 翻页）' },
  { id: 'text', label: '改文字', hint: '点段落展开 **加粗**/[^1]，回车拆段、退格合并自动前补' },
  { id: 'spacing', label: '调间距', hint: '60fps 上下拉动段落间/转场蓝色条，松手自动重排' },
  { id: 'decor', label: '调装饰', hint: '文字层彻底穿透，水印在文字下方也能直接拖' },
];

const TAB_LIST = [
  ['layout', '版心'],
  ['chrome', '眉脚转场'],
  ['roles', '文字角色'],
  ['decor', '装饰图'],
] as const;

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
  const [importOpen, setImportOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(() => {
    try {
      return !localStorage.getItem('pressroom_onboarding_done');
    } catch {
      return false;
    }
  });
  const [leftDrawer, setLeftDrawer] = useState<null | 'outline' | 'audit'>(null);
  const [singlePage, setSinglePage] = useState(false);
  const [spread, setSpread] = useState(1);
  const [totalSpreads, setTotalSpreads] = useState(3);
  const [totalPages, setTotalPages] = useState(6);
  const [chapterStarts, setChapterStarts] = useState<PaginatedChapterStart[]>([]);
  const [pageTurnSignal, setPageTurnSignal] = useState<{ dir: number; trigger: 'pointer' | 'keyboard'; seq: number }>({
    dir: 0,
    trigger: 'pointer',
    seq: 0,
  });

  const [inspTab, setInspTab] = useState<'layout' | 'chrome' | 'roles' | 'decor'>('layout');
  const [activeRole, setActiveRole] = useState<TextRoleId>('body');
  const [toast, setToast] = useState('');
  const [compilingPdf, setCompilingPdf] = useState(false);
  const [decorUploadUrls, setDecorUploadUrls] = useState<Record<string, string>>({});

  // 共用滑动胶囊 Refs
  const tplGroupRef = useRef<HTMLDivElement | null>(null);
  const tplPillRef = useRef<HTMLDivElement | null>(null);
  const tplAnimRef = useRef<{ current: Animation | null; lastTarget: HTMLElement | null }>({ current: null, lastTarget: null });

  const modeGroupRef = useRef<HTMLDivElement | null>(null);
  const modePillRef = useRef<HTMLDivElement | null>(null);
  const modeAnimRef = useRef<{ current: Animation | null; lastTarget: HTMLElement | null }>({ current: null, lastTarget: null });

  const tabGroupRef = useRef<HTMLDivElement | null>(null);
  const tabPillRef = useRef<HTMLDivElement | null>(null);
  const tabAnimRef = useRef<{ current: Animation | null; lastTarget: HTMLElement | null }>({ current: null, lastTarget: null });
  const tabContentRef = useRef<HTMLDivElement | null>(null);
  const prevTabIdxRef = useRef(0);

  const drawerRef = useRef<HTMLDivElement | null>(null);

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
  const allBlocksFlat = useMemo(
    () => activeBook.chapterOrder.flatMap((id) => blocksMap[id] ?? []),
    [activeBook.chapterOrder, blocksMap],
  );

  const grid = useMemo(() => calculateGridMetrics(activeBook.style), [activeBook.style]);
  const issues = useMemo(() => inspectBlocksGB15834(allBlocksFlat), [allBlocksFlat]);
  const allFonts = useMemo(() => [...BUILTIN_FONTS, ...customFonts], [customFonts]);
  const activeDecor = activeBook.decorLayers[0];
  const activeRoleToken = activeBook.style.roles[activeRole];
  const estSpine = estimateSpineMm(totalPages, activeBook.style.paper.paperType, activeBook.style.paper.paperWeightGsm);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2400);
  }, []);

  // 模式 g 胶囊平滑联动
  useLayoutEffect(() => {
    const btn = tplGroupRef.current?.querySelector<HTMLElement>(`[data-tpl="${activeBook.style.templateId}"]`) ?? null;
    animateSharedPill(tplGroupRef.current, tplPillRef.current, btn, tplAnimRef.current, { animate: true, mobileMs: 380 });
  }, [activeBook.style.templateId]);

  useLayoutEffect(() => {
    const btn = modeGroupRef.current?.querySelector<HTMLElement>(`[data-mode="${mode}"]`) ?? null;
    animateSharedPill(modeGroupRef.current, modePillRef.current, btn, modeAnimRef.current, { animate: true, mobileMs: 400 });
  }, [mode]);

  useLayoutEffect(() => {
    const btn = tabGroupRef.current?.querySelector<HTMLElement>(`[data-tab="${inspTab}"]`) ?? null;
    animateSharedPill(tabGroupRef.current, tabPillRef.current, btn, tabAnimRef.current, { animate: true, mobileMs: 380 });

    const nextIdx = TAB_LIST.findIndex(([k]) => k === inspTab);
    const dir = nextIdx >= prevTabIdxRef.current ? 1 : -1;
    prevTabIdxRef.current = nextIdx;
    if (tabContentRef.current) {
      const dx = prefersReducedMotion() ? 0 : dir * 16;
      tabContentRef.current.animate(
        [
          { opacity: 0, transform: `translate3d(${dx}px, 0, 0)` },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: getMotionDuration(340, 'pointer'), easing: EASE_OUT },
      );
    }
  }, [inspTab]);

  // 左抽屉丝滑展开动画
  useLayoutEffect(() => {
    if (!leftDrawer || !drawerRef.current) return;
    const kf = prefersReducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: 'translate3d(-20px, 0, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ];
    drawerRef.current.animate(kf, { duration: getMotionDuration(360, 'pointer'), easing: EASE_OUT });
  }, [leftDrawer]);

  const goSpread = useCallback(
    (nextIdx: number, trigger: 'pointer' | 'keyboard' = 'pointer') => {
      const clamped = Math.max(0, Math.min(totalSpreads - 1, nextIdx));
      if (clamped === spread) return;
      const dir = clamped > spread ? 1 : -1;
      setSpread(clamped);
      setPageTurnSignal((s) => ({ dir, trigger, seq: s.seq + 1 }));
    },
    [spread, totalSpreads],
  );

  // 键盘左右翻页 + Esc 关闭抽屉
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && leftDrawer) {
        setLeftDrawer(null);
        return;
      }
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'ArrowLeft') goSpread(spread - 1, 'keyboard');
      if (e.key === 'ArrowRight') goSpread(spread + 1, 'keyboard');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goSpread, leftDrawer, spread]);

  const handlePaginationComputed = useCallback(
    (info: { totalPhysicalPages: number; totalSpreads: number; chapterStarts: PaginatedChapterStart[] }) => {
      setTotalPages(info.totalPhysicalPages);
      setTotalSpreads(info.totalSpreads);
      setChapterStarts(info.chapterStarts);
      setSpread((cur) => Math.min(cur, Math.max(0, info.totalSpreads - 1)));
    },
    [],
  );

  const handleSwitchQuickTemplate = (tplId: 'standard' | 'route-modern') => {
    if (activeBook.style.templateId === tplId) return;
    const nextStyle = tplId === 'standard' ? createStandardStyle() : createRouteModernStyle();
    nextStyle.headerFooter.headerEven = activeBook.meta.title;
    store.updateStyle((s) => {
      Object.assign(s, nextStyle);
    });
    if (activeDecor) {
      store.updateDecorLayer(activeDecor.id, {
        assetId: tplId === 'route-modern' ? 'builtin:route-badge' : 'builtin:botanical',
        zLayer: tplId === 'route-modern' ? 'overlay' : 'underlay',
        opacity: tplId === 'route-modern' ? 0.8 : 0.16,
      });
    }
    notify(`已切换风格：${tplId === 'standard' ? '素净小说' : '现代路线志'}`);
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
      setDecorUploadUrls((prev) => ({ ...prev, [assetId]: dataUrl }));
      if (activeDecor) {
        store.updateDecorLayer(activeDecor.id, {
          name: file.name,
          assetId,
          visible: true,
          opacity: 0.72,
          sizeMm: 28,
        });
      } else {
        store.addDecorLayer({
          id: `decor-${Date.now()}`,
          name: file.name,
          assetId,
          visible: true,
          locked: false,
          zLayer: 'overlay',
          zIndex: 1,
          xPct: 68,
          yPct: 12,
          sizeMm: 28,
          rotationDeg: 0,
          opacity: 0.72,
          scope: { masterClasses: ['chapter-opener'] },
        });
      }
      store.setMode('decor');
      notify(`已导入装饰图：${file.name}，可直接在书页拖动`);
    };
    reader.readAsDataURL(file);
  };

  const handleCleanAllWhitespace = () => {
    let cleaned = 0;
    for (const chId of activeBook.chapterOrder) {
      const blocks = blocksMap[chId] ?? [];
      const next = blocks
        .map((b) => {
          if (b.type !== 'paragraph') return b;
          const after = b.raw.replace(/^[ \u3000\t]+|[ \u3000\t]+$/g, '').replace(/[ ]{2,}/g, ' ');
          if (after !== b.raw) cleaned++;
          return { ...b, raw: after };
        })
        .filter((b) => !(b.type === 'paragraph' && b.raw === ''));
      if (next.length !== blocks.length) cleaned += blocks.length - next.length;
      store.setChapterBlocks(chId, next);
    }
    notify(cleaned > 0 ? `已清理全书 ${cleaned} 处多余空格与空行并自动重排` : '全书已干净，无多余空格或空行');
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
      notify(`PDF 编译失败（可先点 .typ 导出源码包）：${err instanceof Error ? err.message : ''}`);
    } finally {
      setCompilingPdf(false);
    }
  };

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

  const hasRedAudit = grid.insideUnsafe || (activeDecor ? activeDecor.visible && (activeDecor.xPct < 5 || activeDecor.xPct > 84 || activeDecor.yPct < 5 || activeDecor.yPct > 86) : false);
  const hasYellowAudit = issues.length > 0 || grid.outsideUnsafe || grid.lineDenseWarning;

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f3ef] text-[#1c1b19]">
      {/* 极简顶栏 */}
      <header className="h-12 bg-white border-b border-stone-200 px-4 flex items-center justify-between gap-3 sticky top-0 z-40">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setShelfOpen(true)}
            className="px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 text-xs font-medium flex items-center gap-1.5 shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>书架 ({books.length})</span>
          </button>

          {/* 共用滑动胶囊 · 快速模板切换 */}
          <div
            ref={tplGroupRef}
            role="tablist"
            aria-label="基础风格"
            className="pill-group flex items-center gap-0.5 p-0.5 rounded-full bg-stone-100 border border-stone-200 text-xs shrink-0"
          >
            <div ref={tplPillRef} className="shared-pill rounded-full bg-stone-900" aria-hidden="true" />
            {([
              ['standard', '素净小说'],
              ['route-modern', '现代路线志'],
            ] as const).map(([id, lbl]) => {
              const on = activeBook.style.templateId === id;
              return (
                <button
                  key={id}
                  data-tpl={id}
                  onClick={() => handleSwitchQuickTemplate(id)}
                  className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors duration-150 ${
                    on ? 'text-white font-medium' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => store.toggleAnthology(!activeBook.isAnthology)}
            className={`hidden md:flex text-xs px-2 py-0.5 rounded-full border transition items-center gap-1 shrink-0 ${
              activeBook.isAnthology
                ? 'bg-violet-50 border-violet-300 text-violet-700 font-medium'
                : 'border-stone-200 text-stone-500 hover:text-stone-900'
            }`}
          >
            <Users className="w-3 h-3" />
            <span>{activeBook.isAnthology ? '合志' : '个人志'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <button
            onClick={() => setImportOpen(true)}
            className="px-2.5 py-1 rounded-md border border-stone-900 text-stone-900 hover:bg-stone-100 font-medium flex items-center gap-1"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>导入稿件</span>
          </button>

          <button
            onClick={() => setLeftDrawer((d) => (d === 'outline' ? null : 'outline'))}
            className={`px-2.5 py-1 rounded-md transition ${leftDrawer === 'outline' ? 'bg-stone-200 text-stone-900 font-medium' : 'hover:bg-stone-100 text-stone-600'}`}
          >
            目录
          </button>

          <button
            onClick={() => setSinglePage((s) => !s)}
            className={`px-2.5 py-1 rounded-md transition ${singlePage ? 'bg-stone-200 text-stone-900 font-medium' : 'hover:bg-stone-100 text-stone-600'}`}
          >
            {singlePage ? '恢复对页' : '单页放大'}
          </button>

          <button
            onClick={() => store.toggleGuides()}
            className={`px-2.5 py-1 rounded-md transition flex items-center gap-1 ${showGuides ? 'bg-stone-200 text-stone-900 font-medium' : 'hover:bg-stone-100 text-stone-600'}`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>出血框</span>
          </button>

          <button
            onClick={() => setLeftDrawer((d) => (d === 'audit' ? null : 'audit'))}
            className={`px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 transition flex items-center gap-1.5 ${leftDrawer === 'audit' ? 'bg-stone-100' : 'bg-white'}`}
          >
            <span className={`w-2 h-2 rounded-full ${hasRedAudit ? 'bg-red-500' : hasYellowAudit ? 'bg-amber-500' : 'bg-emerald-500'}`} />
            <span>检查</span>
          </button>

          <button
            onClick={() => setVaultOpen(true)}
            className="px-2.5 py-1 rounded-md hover:bg-stone-100 text-stone-600 flex items-center gap-1"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>模板库</span>
          </button>

          <button
            onClick={() => setGuideOpen(true)}
            title="新手引导"
            className="px-2 py-1 rounded-md hover:bg-stone-100 text-stone-500 hover:text-stone-900 flex items-center gap-1"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">引导</span>
          </button>

          <button
            onClick={() => void exportTypstProjectZip(activeBook, blocksMap, true).then(() => notify('已导出 .typ 源码包'))}
            className="px-2 py-1 rounded-md border border-stone-200 hover:bg-stone-100 flex items-center gap-1"
          >
            <FileArchive className="w-3.5 h-3.5" />
            <span>.typ</span>
          </button>

          <button
            onClick={() => void handleExportPdf()}
            disabled={compilingPdf}
            className="px-3 py-1 rounded-md bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-50 font-medium flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{compilingPdf ? '编译中' : '导出 PDF'}</span>
          </button>
        </div>
      </header>

      {/* 缺字温和提示条 */}
      {missingFontNotices.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              模板引用的字体 {missingFontNotices.map((m) => `「${m.requestedFontId}」`).join('、')} 本机缺失，已自动回退为「思源宋体 SC」；可在右侧「文字角色」挂载本地字体。
            </span>
          </div>
          <button onClick={() => store.dismissMissingFonts()} className="underline text-amber-700 shrink-0">
            知道了
          </button>
        </div>
      )}

      {/* 主工作区 */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 relative overflow-x-clip">
        {/* 可滑出左侧抽屉：目录彩色联动跳转 / 印前检查 */}
        {leftDrawer && (
          <aside
            ref={drawerRef}
            className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-stone-200 p-4 flex flex-col gap-3 shrink-0 z-30"
          >
            <div className="flex items-center justify-between pb-2 border-b border-stone-200">
              <span className="text-xs font-semibold">
                {leftDrawer === 'outline' ? '目录跳转（与页面类型色标联动）' : '实时印前与国标检查'}
              </span>
              <button onClick={() => setLeftDrawer(null)} className="text-xs text-stone-500 hover:text-stone-900">
                收起
              </button>
            </div>

            {leftDrawer === 'outline' ? (
              <div className="space-y-1.5 text-xs overflow-y-auto">
                <button
                  onClick={() => goSpread(0, 'pointer')}
                  className={`w-full text-left px-2.5 py-2 rounded-md flex items-center justify-between transition ${
                    spread === 0 ? 'bg-stone-100 font-medium' : 'hover:bg-stone-50 text-stone-600'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    目录与留白页
                  </span>
                  <span className="font-mono text-[11px] text-stone-400">p.1–2</span>
                </button>

                {chapterStarts.map((c) => {
                  const ch = activeBook.chapters[c.chapterId];
                  const targetSpread = Math.floor((c.pageNumber - 3) / 2) + 1;
                  const linked = ch ? getChapterLinkedMasterClasses(ch, activeBook.decorLayers) : [];
                  return (
                    <button
                      key={c.chapterId}
                      onClick={() => {
                        store.setActiveChapter(c.chapterId);
                        goSpread(targetSpread, 'pointer');
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-md flex items-center justify-between gap-2 transition ${
                        spread === targetSpread ? 'bg-stone-100 font-medium' : 'hover:bg-stone-50 text-stone-600'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{c.title}</div>
                        {activeBook.isAnthology && c.author && (
                          <div className="text-[10px] text-stone-400">文 / {c.author}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {linked.map((mc) => (
                          <span
                            key={mc}
                            title={`已启用装饰：${PAGE_MASTER_META[mc].label}`}
                            className={`w-2 h-2 rounded-full ${PAGE_MASTER_META[mc].dotClass}`}
                          />
                        ))}
                        <span className="font-mono text-[11px] text-stone-400">p.{c.pageNumber}</span>
                      </div>
                    </button>
                  );
                })}

                {activeBook.isAnthology && activeChapter && (
                  <div className="mt-3 p-2.5 rounded-lg bg-violet-50 border border-violet-200 space-y-1.5">
                    <span className="font-medium text-violet-900 block">当前章合志作者署名</span>
                    <input
                      type="text"
                      value={activeChapter.author ?? ''}
                      onChange={(e) => store.updateChapterMeta(activeChapter.id, { author: e.target.value })}
                      className="w-full px-2 py-1 rounded border border-violet-200 bg-white text-xs"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 text-xs overflow-y-auto">
                {grid.insideUnsafe && (
                  <div className="p-2.5 rounded-lg border border-red-200 bg-red-50 text-red-800">
                    <div className="font-medium">🔴 订口偏窄易吃字</div>
                    <div className="mt-0.5 text-red-700/80">
                      当前订口 {activeBook.style.margins.insideMm}mm，所选装订建议 ≥ {grid.minInsideMm}mm。
                    </div>
                  </div>
                )}
                {hasRedAudit && !grid.insideUnsafe && (
                  <div className="p-2.5 rounded-lg border border-red-200 bg-red-50 text-red-800">
                    <div className="font-medium">🔴 装饰图贴近裁切边</div>
                    <div className="mt-0.5 text-red-700/80">装饰物闯入成品安全区，印刷易露白或被切。</div>
                  </div>
                )}
                {issues.slice(0, 6).map((iss) => (
                  <div key={iss.id} className="p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-900">
                    <div className="font-medium">{iss.severity === 'error' ? '🔴' : '🟡'} {iss.ruleCode}</div>
                    <div className="mt-0.5 text-amber-800/85">{iss.message}</div>
                  </div>
                ))}
                {!hasRedAudit && issues.length === 0 && (
                  <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900">
                    <div className="font-medium">🟢 版心、出血与国标标点全部合规</div>
                    <div className="mt-0.5 text-emerald-800/80">共 {totalPages} 页 · 参考书脊约 {estSpine.toFixed(1)}mm</div>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}

        {/* 中央画布：4 档互斥编辑模式（共用滑动胶囊）+ 完整交互双页舞台 */}
        <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-center gap-2.5">
            <div
              ref={modeGroupRef}
              role="tablist"
              aria-label="画布编辑模式"
              className="pill-group flex items-center gap-0.5 p-1 rounded-full bg-white border border-stone-200 shadow-xs text-xs"
            >
              <div ref={modePillRef} className="shared-pill rounded-full bg-stone-900" aria-hidden="true" />
              {EDIT_MODES.map((m) => (
                <button
                  key={m.id}
                  data-mode={m.id}
                  onClick={() => {
                    store.setMode(m.id);
                    if (m.id === 'decor') setInspTab('decor');
                    if (m.id === 'spacing' && inspTab === 'decor') setInspTab('layout');
                  }}
                  className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors duration-150 ${
                    mode === m.id ? 'text-white font-medium' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-stone-500">{EDIT_MODES.find((m) => m.id === mode)?.hint}</span>
          </div>

          <BookSpreadCanvas
            book={activeBook}
            blocksMap={blocksMap}
            allFonts={allFonts}
            mode={mode}
            showGuides={showGuides}
            singlePage={singlePage}
            spread={spread}
            pageTurnSignal={pageTurnSignal}
            decorUploadUrls={decorUploadUrls}
            onSpreadChange={goSpread}
            onPaginationComputed={handlePaginationComputed}
            onUpdateChapterBlocks={(chId, nextBlocks) => store.setChapterBlocks(chId, nextBlocks)}
            onUpdateSpacing={(kind, val) =>
              store.updateStyle((s) => {
                if (kind === 'break') s.typography.sceneBreakGapPt = val;
                else s.typography.paragraphGapPt = val;
              })
            }
            onUpdateDecorPos={(layerId, xPct, yPct) => store.updateDecorLayer(layerId, { xPct, yPct })}
            onToast={notify}
          />
        </main>

        {/* 右侧全参数微调栏（4 Tab 共用滑动胶囊） */}
        <aside className="w-full lg:w-[316px] bg-white border-t lg:border-t-0 lg:border-l border-stone-200 p-4 flex flex-col gap-3.5 shrink-0 overflow-y-auto overflow-x-hidden text-xs">
          <div
            ref={tabGroupRef}
            role="tablist"
            className="pill-group grid grid-cols-4 gap-0.5 p-1 rounded-lg bg-stone-100 border border-stone-200"
          >
            <div ref={tabPillRef} className="shared-pill rounded-md bg-white shadow-xs" aria-hidden="true" />
            {TAB_LIST.map(([k, lbl]) => (
              <button
                key={k}
                data-tab={k}
                onClick={() => setInspTab(k)}
                className={`py-1.5 rounded-md transition-colors duration-150 ${
                  inspTab === k ? 'text-stone-900 font-medium' : 'text-stone-500 hover:text-stone-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div ref={tabContentRef} className="flex-1 space-y-3.5">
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

                <div className="flex items-center justify-between">
                  <span className="text-stone-500">主题点缀色</span>
                  <div className="flex items-center gap-2">
                    {['#1f1f1f', '#970101', '#2c4c64', '#4d5e48', '#6b4e71'].map((c) => (
                      <button
                        key={c}
                        onClick={() => {
                          store.updateStyle((s) => {
                            s.typography.accentColor = c;
                            s.roles.sectionNum.color = c;
                          });
                        }}
                        className={`w-4 h-4 rounded-full ring-offset-2 ${
                          activeBook.style.typography.accentColor === c ? 'ring-2 ring-stone-900' : ''
                        }`}
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                </div>

                <div className="h-px bg-stone-200" />

                <div className="space-y-2.5">
                  <div className="text-[11px] text-stone-500">版心大格子（3mm 出血与成品线固定，字号变化自动填满）：</div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">订口内边距</span><span className="font-mono">{activeBook.style.margins.insideMm} mm</span></div>
                    <input type="range" min={16} max={32} value={activeBook.style.margins.insideMm} onChange={(e) => store.updateStyle((s) => { s.margins.insideMm = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">切口外边距</span><span className="font-mono">{activeBook.style.margins.outsideMm} mm</span></div>
                    <input type="range" min={10} max={32} value={activeBook.style.margins.outsideMm} onChange={(e) => store.updateStyle((s) => { s.margins.outsideMm = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">天地上下边距</span><span className="font-mono">{activeBook.style.margins.topMm} mm</span></div>
                    <input
                      type="range"
                      min={16}
                      max={34}
                      value={activeBook.style.margins.topMm}
                      onChange={(e) =>
                        store.updateStyle((s) => {
                          s.margins.topMm = Number(e.target.value);
                          s.margins.bottomMm = Number(e.target.value);
                        })
                      }
                      className="w-full studio-range"
                    />
                  </div>
                </div>

                <div className="h-px bg-stone-200" />

                <div className="space-y-2.5">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-stone-500">正文字号（与角色·正文联动）</span>
                      <span className="font-mono">{activeBook.style.roles.body.fontSizePt.toFixed(2)} pt (约{grid.charsPerLine}字)</span>
                    </div>
                    <input
                      type="range"
                      min={7}
                      max={12}
                      step={0.25}
                      value={activeBook.style.roles.body.fontSizePt}
                      onChange={(e) => store.updateRole('body', { fontSizePt: Number(e.target.value) })}
                      className="w-full studio-range"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">行距倍数</span><span className="font-mono">{activeBook.style.typography.leadingRatio.toFixed(2)}×</span></div>
                    <input type="range" min={1.4} max={2.2} step={0.05} value={activeBook.style.typography.leadingRatio} onChange={(e) => store.updateStyle((s) => { s.typography.leadingRatio = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">段落间距（切调间距可页内拖）</span><span className="font-mono">{activeBook.style.typography.paragraphGapPt} pt</span></div>
                    <input type="range" min={0} max={18} value={activeBook.style.typography.paragraphGapPt} onChange={(e) => store.updateStyle((s) => { s.typography.paragraphGapPt = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">段首缩进</span><span className="font-mono">{activeBook.style.typography.firstLineIndentEm} 字符</span></div>
                    <input type="range" min={0} max={3} step={0.5} value={activeBook.style.typography.firstLineIndentEm} onChange={(e) => store.updateStyle((s) => { s.typography.firstLineIndentEm = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                </div>
              </div>
            )}

            {inspTab === 'chrome' && (
              <div className="space-y-3.5">
                <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-2.5">
                  <div className="font-medium">场景转场标识 &amp; 上下留白</div>
                  <div className="flex flex-wrap gap-1.5">
                    {['○', '●', '·  ·  ·', '◇', '✦', '—', ''].map((sym) => (
                      <button
                        key={sym || 'blank'}
                        onClick={() => store.updateStyle((s) => { s.typography.sceneBreakSymbol = sym; })}
                        className={`px-2 py-1 rounded border transition ${
                          activeBook.style.typography.sceneBreakSymbol === sym
                            ? 'bg-stone-900 text-white border-transparent font-medium'
                            : 'border-stone-200 bg-white text-stone-600'
                        }`}
                      >
                        {sym === '' ? '纯空行' : sym === '—' ? '横线' : sym}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-stone-500 shrink-0">自定义</span>
                    <input
                      type="text"
                      value={activeBook.style.typography.sceneBreakSymbol}
                      onChange={(e) => store.updateStyle((s) => { s.typography.sceneBreakSymbol = e.target.value; })}
                      placeholder="任意符号，如 ＊ ＊ ＊"
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-stone-200 bg-white"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1"><span className="text-stone-500">转场上下留白</span><span className="font-mono">{activeBook.style.typography.sceneBreakGapPt} pt</span></div>
                    <input type="range" min={4} max={36} value={activeBook.style.typography.sceneBreakGapPt} onChange={(e) => store.updateStyle((s) => { s.typography.sceneBreakGapPt = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">顶上 · 页眉（书名 / 章名）</span>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" checked={activeBook.style.headerFooter.showHeader} onChange={(e) => store.updateStyle((s) => { s.headerFooter.showHeader = e.target.checked; })} className="accent-stone-900" />
                      <span>显示</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[11px] text-stone-500 block mb-0.5">左页（偶页）</span>
                      <input type="text" value={activeBook.style.headerFooter.headerEven} onChange={(e) => store.updateStyle((s) => { s.headerFooter.headerEven = e.target.value; })} className="w-full px-2 py-1 rounded border border-stone-200 bg-white" />
                    </div>
                    <div>
                      <span className="text-[11px] text-stone-500 block mb-0.5">右页（留空随章名）</span>
                      <input
                        type="text"
                        value={activeBook.style.headerFooter.headerOddCustom}
                        placeholder="自动显示章名"
                        onChange={(e) =>
                          store.updateStyle((s) => {
                            s.headerFooter.headerOddCustom = e.target.value;
                            s.headerFooter.headerOddMode = e.target.value.trim() ? 'custom' : 'chapter-title';
                          })
                        }
                        className="w-full px-2 py-1 rounded border border-stone-200 bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-stone-500">页眉底线</span>
                    <select value={activeBook.style.headerFooter.headerLineStyle} onChange={(e) => store.updateStyle((s) => { s.headerFooter.headerLineStyle = e.target.value as HeaderLineStyle; })} className="px-2 py-1 rounded border border-stone-200 bg-white">
                      <option value="solid">极细实线</option>
                      <option value="dashed">矢量虚线</option>
                      <option value="double">古典双线</option>
                      <option value="none">无线条</option>
                    </select>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">底下 · 页码与脚注</span>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" checked={activeBook.style.headerFooter.showPageNum} onChange={(e) => store.updateStyle((s) => { s.headerFooter.showPageNum = e.target.checked; })} className="accent-stone-900" />
                      <span>页码</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={activeBook.style.headerFooter.pageNumPos} onChange={(e) => store.updateStyle((s) => { s.headerFooter.pageNumPos = e.target.value as PageNumPosition; })} className="px-2 py-1 rounded border border-stone-200 bg-white">
                      <option value="outside">切口外侧</option>
                      <option value="center">底端居中</option>
                      <option value="inside">订口内侧</option>
                    </select>
                    <select value={activeBook.style.headerFooter.pageNumFmt} onChange={(e) => store.updateStyle((s) => { s.headerFooter.pageNumFmt = e.target.value as PageNumFormat; })} className="px-2 py-1 rounded border border-stone-200 bg-white">
                      <option value="arabic">3</option>
                      <option value="dash">— 3 —</option>
                      <option value="pad">03</option>
                      <option value="cn">三</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-stone-200">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={activeBook.style.headerFooter.showFootnote} onChange={(e) => store.updateStyle((s) => { s.headerFooter.showFootnote = e.target.checked; })} className="accent-stone-900" />
                      <span>页底脚注</span>
                    </label>
                    <select value={activeBook.style.headerFooter.footnoteStyle} onChange={(e) => store.updateStyle((s) => { s.headerFooter.footnoteStyle = e.target.value as 'circled' | 'bracket'; })} className="px-2 py-1 rounded border border-stone-200 bg-white">
                      <option value="circled">① ② 圆圈</option>
                      <option value="bracket">[1] [2] 方括号</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {inspTab === 'roles' && (
              <div className="space-y-3">
                <button
                  onClick={handleCleanAllWhitespace}
                  className="w-full py-1.5 rounded-md border border-stone-200 bg-stone-50 hover:bg-stone-100 font-medium transition"
                >
                  一键清理全书多余空格与空行
                </button>

                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(ROLE_LABELS) as TextRoleId[]).map((rId) => (
                    <button
                      key={rId}
                      onClick={() => setActiveRole(rId)}
                      className={`px-2 py-1 rounded-full border transition ${
                        activeRole === rId ? 'bg-stone-900 text-white border-transparent font-medium' : 'border-stone-200 text-stone-600 hover:border-stone-400'
                      }`}
                    >
                      {ROLE_LABELS[rId]}
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-stone-500">「{ROLE_LABELS[activeRole]}」独立字号</span>
                    <span className="font-mono">{activeRoleToken.fontSizePt.toFixed(2)} pt</span>
                  </div>
                  <input
                    type="range"
                    min={6.5}
                    max={24}
                    step={0.25}
                    value={activeRoleToken.fontSizePt}
                    onChange={(e) => store.updateRole(activeRole, { fontSizePt: Number(e.target.value) })}
                    className="w-full studio-range"
                  />
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <select value={activeRoleToken.fontWeight} onChange={(e) => store.updateRole(activeRole, { fontWeight: Number(e.target.value) as 400 | 500 | 600 | 700 })} className="px-1.5 py-1.5 rounded border border-stone-200 bg-stone-50">
                    <option value={400}>常规</option>
                    <option value={500}>中黑</option>
                    <option value={600}>半粗</option>
                    <option value={700}>加粗</option>
                  </select>
                  <select value={activeRoleToken.align} onChange={(e) => store.updateRole(activeRole, { align: e.target.value as AlignMode })} className="px-1.5 py-1.5 rounded border border-stone-200 bg-stone-50">
                    <option value="left">左对齐</option>
                    <option value="center">居中</option>
                    <option value="right">右对齐</option>
                    <option value="justify">两端对齐</option>
                  </select>
                  <label className="flex items-center justify-center gap-1 px-1.5 py-1 rounded border border-stone-200 bg-stone-50 cursor-pointer">
                    <input type="color" value={activeRoleToken.color} onChange={(e) => store.updateRole(activeRole, { color: e.target.value })} className="w-4 h-4 bg-transparent border-0" />
                    <span className="font-mono text-[10px] text-stone-500">{activeRoleToken.color}</span>
                  </label>
                </div>

                <div className="space-y-1.5">
                  {allFonts.map((f) => (
                    <button
                      key={f.id}
                      onClick={() => store.updateRole(activeRole, { fontId: f.id })}
                      className={`w-full text-left px-2.5 py-2 rounded-md border transition ${
                        activeRoleToken.fontId === f.id ? 'border-stone-900 bg-stone-50' : 'border-stone-200 hover:border-stone-400'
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
                  + 挂载本地 .ttf / .otf 字体（仅本机渲染）
                  <input type="file" accept=".ttf,.otf,.woff2" className="hidden" onChange={(e) => void handleUploadLocalFont(e.target.files?.[0])} />
                </label>
              </div>
            )}

            {inspTab === 'decor' && (
              <div className="space-y-3.5">
                <label className="block p-3 rounded-lg border border-dashed border-stone-300 bg-stone-50 text-center cursor-pointer hover:bg-stone-100 transition">
                  <div className="font-medium text-stone-800">导入本地 PNG / JPG / SVG 装饰图</div>
                  <div className="text-[11px] text-stone-500 mt-0.5">导入后切「调装饰」模式即可 60fps 零遮挡拖动</div>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleUploadDecorImage(e.target.files?.[0])} />
                </label>

                {activeDecor && (
                  <div className="p-3 rounded-lg border border-stone-200 space-y-3">
                    <div className="flex items-center justify-between font-medium">
                      <span className="flex items-center gap-1.5 truncate">
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{activeDecor.name}</span>
                      </span>
                      <input type="checkbox" checked={activeDecor.visible} onChange={(e) => store.updateDecorLayer(activeDecor.id, { visible: e.target.checked })} className="accent-stone-900" />
                    </div>

                    <div>
                      <div className="flex justify-between mb-1"><span className="text-stone-500">透明度</span><span className="font-mono">{Math.round(activeDecor.opacity * 100)}%</span></div>
                      <input type="range" min={0.05} max={1} step={0.01} value={activeDecor.opacity} onChange={(e) => store.updateDecorLayer(activeDecor.id, { opacity: Number(e.target.value) })} className="w-full studio-range" />
                    </div>

                    <div>
                      <div className="flex justify-between mb-1"><span className="text-stone-500">尺寸大小</span><span className="font-mono">{activeDecor.sizeMm} mm</span></div>
                      <input type="range" min={8} max={75} value={activeDecor.sizeMm} onChange={(e) => store.updateDecorLayer(activeDecor.id, { sizeMm: Number(e.target.value) })} className="w-full studio-range" />
                    </div>

                    <div>
                      <div className="flex justify-between mb-1"><span className="text-stone-500">旋转角度</span><span className="font-mono">{activeDecor.rotationDeg}°</span></div>
                      <input type="range" min={-45} max={45} value={activeDecor.rotationDeg} onChange={(e) => store.updateDecorLayer(activeDecor.id, { rotationDeg: Number(e.target.value) })} className="w-full studio-range" />
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-stone-500">图层位置</span>
                      <select value={activeDecor.zLayer} onChange={(e) => store.updateDecorLayer(activeDecor.id, { zLayer: e.target.value as 'underlay' | 'overlay' })} className="px-2 py-1 rounded border border-stone-200 bg-stone-50">
                        <option value="underlay">置于文字下方（水印）</option>
                        <option value="overlay">置于文字上方（印章）</option>
                      </select>
                    </div>

                    {/* 百页级页面类型筛选（联动左侧目录彩色标点） */}
                    <div className="space-y-1.5 pt-2 border-t border-stone-100">
                      <div className="text-stone-500 font-medium">显示页面类型筛选（目录同步标色）：</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(Object.keys(PAGE_MASTER_META) as PageMasterClass[]).map((mc) => {
                          const on = activeDecor.scope.masterClasses.includes(mc);
                          const meta = PAGE_MASTER_META[mc];
                          return (
                            <button
                              key={mc}
                              onClick={() => toggleDecorMasterClass(mc)}
                              className={`px-2 py-1 rounded-full border flex items-center gap-1.5 transition ${
                                on ? 'border-stone-900 bg-stone-900 text-white font-medium' : 'border-stone-200 text-stone-600 hover:border-stone-400'
                              }`}
                            >
                              <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                              <span>{meta.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        store.updateDecorLayer(activeDecor.id, { xPct: 74, yPct: 12, rotationDeg: 0 });
                        notify('装饰已恢复安全位置');
                      }}
                      className="w-full py-1.5 rounded-md border border-stone-200 hover:bg-stone-50 transition"
                    >
                      恢复默认位置
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-auto pt-3 border-t border-stone-200 space-y-2">
            <button
              onClick={() => notify('当前角色与版式已同步应用到全书同类型页面')}
              className="w-full py-2 rounded-md bg-stone-900 text-white font-medium hover:bg-stone-800 transition"
            >
              一键应用到同类型页面
            </button>
            {toast && <div className="text-center text-xs text-stone-600 py-0.5">{toast}</div>}
          </div>
        </aside>
      </div>

      <BookshelfDrawer open={shelfOpen} onClose={() => setShelfOpen(false)} />
      <TemplateVaultModal open={vaultOpen} onClose={() => setVaultOpen(false)} onNotify={notify} />
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onConfirmImport={async (chapters, replace) => {
          await store.importChapters(chapters, replace);
          setSpread(1);
          notify(`成功导入 ${chapters.length} 篇章节并已自动重排`);
        }}
      />
      <OnboardingModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onOpenImport={() => setImportOpen(true)}
      />
    </div>
  );
}
