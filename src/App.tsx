import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileUp,
  GripVertical,
  HelpCircle,
  ImagePlus,
  Layers,
  LayoutGrid,
  Plus,
  Sparkles,
  Trash2,
  Undo2,
  Users,
} from 'lucide-react';
import { usePressStore } from './app/usePressStore';
import {
  BINDING_MIN_INSIDE_MM,
  PAPER_RECOMMENDED_MARGINS,
  calculateGridMetrics,
} from './core/grid/gridCalculator';
import { pageViews } from './core/grid/pageViews';
import {
  BUILTIN_FONTS,
  PAGE_MASTER_META,
  createAo3ClassicStyle,
  createDualColumnStyle,
  createEditorialSansStyle,
  createRouteModernStyle,
  createStandardStyle,
  getChapterLinkedMasterClasses,
} from './core/style/presets';
import type {
  AlignMode,
  BindingType,
  BookProject,
  CanvasEditMode,
  ContentBlock,
  HeaderLineStyle,
  PageMasterClass,
  PageNumFormat,
  PageNumPosition,
  PaperSize,
  TemplateId,
  TextRoleId,
} from './core/schema/types';
import { inspectBlocksGB15834 } from './core/text/textCleaner';
import { countBodyWords } from './core/text/wordCount';
import { generateTypstSource } from './core/typst/generator';
import {
  clearLocalCompilerFonts,
  compileTypstToPdf,
  ensureBuiltinFontsLoaded,
  rasterizeImageWithOpacity,
  registerLocalFontBuffer,
} from './engine/typstCompiler';
import { clearLocalPreviewFonts, mountLocalPreviewFont, readFontFamily } from './engine/localFonts';
import { db } from './infra/db';
import { exportTypstProjectZip } from './infra/exporters';
import { exportProjectBackup, importProjectBackup } from './infra/backup';
import { sanitizeFilename, sanitizeSvgMarkup } from './core/schema/sanitize';
import { BookSpreadCanvas } from './ui/BookSpreadCanvas';
import type { BlockLocation, PaginatedChapterStart } from './ui/book/useBookPagination';
import type { PageTurnSignal } from './ui/book/usePageTurn';
import { BookshelfDrawer } from './ui/BookshelfDrawer';
import { AuditPanel, type LocatedIssue } from './ui/AuditPanel';
import { BINDING_META, evaluatePrintSpec } from './core/print/printSpec';
import { PrintSpecCard } from './ui/PrintSpecCard';
import { FoldSettingsPanel } from './ui/FoldSettingsPanel';
import { CoverPreviewModal } from './ui/CoverPreviewModal';
import { PdfProofDialog } from './ui/PdfProofDialog';
import { ChapterDetails } from './ui/ChapterDetails';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { ImportModal } from './ui/ImportModal';
import { IllustrationModal, type IllustrationDraft } from './ui/IllustrationModal';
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
  quote: '引文 / AO3档案',
  footnote: '页底脚注',
  header: '页眉',
  pageNum: '页码',
};

const EDIT_MODES: Array<{ id: CanvasEditMode; label: string; hint: string }> = [
  { id: 'preview', label: '纯预览', hint: '浏览器编辑预览，支持 ← → 翻页。印刷版请查看 PDF 校样。' },
  { id: 'text', label: '改文字', hint: '点击任意页编辑整段，选中文字或直接为整段设置格式' },
  { id: 'spacing', label: '调间距', hint: '60fps 上下拉动段落间/转场蓝色条，松手自动重排' },
  { id: 'decor', label: '调装饰', hint: '文字层彻底穿透，水印在文字下方也能直接拖' },
];

const TAB_LIST = [
  ['layout', '版心'],
  ['chrome', '眉脚转场'],
  ['roles', '文字角色'],
  ['decor', '装饰图'],
] as const;

const QUICK_TEMPLATES = {
  standard: { name: '素净小说', create: createStandardStyle },
  'route-modern': { name: '现代', create: createRouteModernStyle },
  'editorial-sans': { name: '极简杂志', create: createEditorialSansStyle },
  'dual-column': { name: '双栏轻刊', create: createDualColumnStyle },
  'ao3-classic': { name: 'AO3', create: createAo3ClassicStyle },
} satisfies Record<TemplateId, { name: string; create: typeof createStandardStyle }>;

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
    saveState,
    saveError,
    hydrateError,
    undoStack,
    hydrated,
  } = store;

  const [shelfOpen, setShelfOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [foldModalOpen, setFoldModalOpen] = useState(false);
  const [illustrationTarget, setIllustrationTarget] = useState<{
    chapterId: string;
    blockId?: string;
    afterBlockId?: string;
  } | null>(null);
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
  const [blockLocations, setBlockLocations] = useState<Record<string, BlockLocation[]>>({});
  const [pageTurnSignal, setPageTurnSignal] = useState<PageTurnSignal>({
    trigger: 'pointer',
    seq: 0,
  });
  const [highlightBlockSignal, setHighlightBlockSignal] = useState<{ blockId: string; sliceStart: number; seq: number } | null>(null);
  const [selectedAuditIssue, setSelectedAuditIssue] = useState<string | null>(null);
  const [fixingPunctuation, setFixingPunctuation] = useState(false);

  const [inspTab, setInspTab] = useState<'layout' | 'chrome' | 'roles' | 'decor'>('layout');
  const [activeRole, setActiveRole] = useState<TextRoleId>('body');
  const [activeDecorId, setActiveDecorId] = useState<string | null>(null);
  const [dragChapterIdx, setDragChapterIdx] = useState<number | null>(null);
  const [dropChapterIdx, setDropChapterIdx] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [compilingPdf, setCompilingPdf] = useState(false);
  const [compilingMsg, setCompilingMsg] = useState('');
  const [pdfProof, setPdfProof] = useState<{
    blob: Blob; filename: string; book: BookProject; blocks: Record<string, ContentBlock[]>; initialPage: number;
  } | null>(null);
  const [printed, setPrinted] = useState<{
    book: BookProject; blocks: Record<string, ContentBlock[]>; count: number;
  } | null>(null);
  const recordPageCount = useCallback((count: number) => {
    if (pdfProof) setPrinted({ book: pdfProof.book, blocks: pdfProof.blocks, count });
  }, [pdfProof]);
  const [decorUploadUrls, setDecorUploadUrls] = useState<Record<string, string>>({});
  const [pendingDeleteChapter, setPendingDeleteChapter] = useState<{ id: string; title: string } | null>(null);

  // 装饰图 / 字体的 object URL 需要显式回收，否则每导一次图就泄漏一块内存
  const objectUrlsRef = useRef<string[]>([]);
  const trackObjectUrl = useCallback((url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  }, []);
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.length = 0;
    };
  }, []);

  const handleUndo = useCallback(async () => {
    const label = await usePressStore.getState().undoLastEdit();
    if (label) {
      setToast(`已撤销：${label}`);
      window.setTimeout(() => setToast((cur) => (cur.startsWith('已撤销：') ? '' : cur)), 2400);
    } else {
      setToast('没有可撤销的操作');
      window.setTimeout(() => setToast((cur) => (cur === '没有可撤销的操作' ? '' : cur)), 2000);
    }
  }, []);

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
    let cancelled = false;
    void (async () => {
      await store.hydrate();
      // 从 IndexedDB 恢复已导入的装饰图片素材
      const imageRows = await db.assets
        .where('kind')
        .equals('image')
        .toArray()
        .catch(() => []);
      if (!cancelled && imageRows.length > 0) {
        const map: Record<string, string> = {};
        for (const row of imageRows) {
          map[row.id] = trackObjectUrl(URL.createObjectURL(row.blob));
        }
        setDecorUploadUrls((prev) => ({ ...map, ...prev }));
      }
      // 本地字体要在刷新后重新挂载，否则导出 PDF 会静默回退到内置字体
      const fonts = await store.loadLocalFonts();
      for (const item of fonts) {
        if (cancelled) break;
        try {
          await mountLocalPreviewFont(item.descriptor, item.bytes);
          await registerLocalFontBuffer(item.bytes);
        } catch {
          // 单个字体损坏不应该阻断其他字体挂载
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 关闭页面前提醒：保存出错，或还有正在编辑、尚未提交到状态里的段落
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const state = usePressStore.getState();
      const editing =
        document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable;
      if (state.saveState === 'error' || state.saveState === 'saving' || editing) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // 多标签页同时编辑同一本书会互相覆盖：保存后广播，收到的标签页给出提示
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('pressroom-book-sync');
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; bookId?: string } | null;
      if (!data || data.type !== 'book-updated') return;
      if (data.bookId === usePressStore.getState().activeBookId) {
        const msg = '另一个标签页已保存这本书。这里的旧版本会被阻止覆盖已保存的书稿。';
        setToast(msg);
        window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 4000);
      }
    };
    return () => channel.close();
  }, []);

  useEffect(() => {
    if (saveState !== 'saved' || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('pressroom-book-sync');
    channel.postMessage({ type: 'book-updated', bookId: activeBookId });
    channel.close();
  }, [saveState, activeBookId]);

  useEffect(() => {
    document.body.dataset.mode = mode;
  }, [mode]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? books[0],
    [books, activeBookId],
  );
  const activeChapter = activeBook.chapters[activeChapterId] ?? activeBook.chapters[activeBook.chapterOrder[0]];
  const wordCounts = useMemo(() => {
    const byChapter = new Map<string, number>();
    let total = 0;
    for (const chapterId of activeBook.chapterOrder) {
      const count = countBodyWords(blocksMap[chapterId] ?? []);
      byChapter.set(chapterId, count);
      total += count;
    }
    return { byChapter, total };
  }, [activeBook.chapterOrder, blocksMap]);

  // 分章计算国标检查问题，附带章节名、物理页码与对页索引，支持点击一键回跳定位
  const locatedIssues = useMemo(() => {
    const out: LocatedIssue[] = [];
    for (const chId of activeBook.chapterOrder) {
      const ch = activeBook.chapters[chId];
      const blocks = blocksMap[chId] ?? [];
      const blockOrder = new Map(blocks.map((block, index) => [block.id, index]));
      const found = inspectBlocksGB15834(blocks).sort((left, right) =>
        (blockOrder.get(left.blockId) ?? 0) - (blockOrder.get(right.blockId) ?? 0) ||
        (left.offset ?? 0) - (right.offset ?? 0),
      );
      for (const iss of found) {
        const slices = blockLocations[iss.blockId] ?? [];
        const offset = iss.offset ?? 0;
        const loc = slices.find((slice) => slice.sliceStart <= offset && offset < slice.sliceEnd) ?? slices[0];
        const excerptStart = Math.max(0, offset - 12);
        out.push({
          ...iss,
          chapterId: chId,
          chapterTitle: ch?.title ?? '未命名章节',
          pageNumber: loc?.pageNumber,
          spreadIndex: loc?.spreadIndex,
          sliceStart: loc?.sliceStart ?? 0,
          excerpt: `${excerptStart > 0 ? '…' : ''}${iss.before.slice(excerptStart, excerptStart + 36)}${iss.before.length > excerptStart + 36 ? '…' : ''}`,
        });
      }
    }
    return out;
  }, [activeBook.chapterOrder, activeBook.chapters, blocksMap, blockLocations]);

  const grid = useMemo(() => calculateGridMetrics(activeBook.style), [activeBook.style]);
  const allFonts = useMemo(() => [...BUILTIN_FONTS, ...customFonts], [customFonts]);
  const activeDecor =
    activeBook.decorLayers.find((l) => l.id === activeDecorId) ?? activeBook.decorLayers[0] ?? null;
  const activeRoleToken = activeBook.style.roles[activeRole];

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2400);
  }, []);

  // 模式 g 胶囊平滑联动（必须依赖 hydrated，否则首次打开时 ref 为 null 导致默认选中的白色文字没有黑色胶囊背景）
  useLayoutEffect(() => {
    if (!hydrated) return;
    const btn = tplGroupRef.current?.querySelector<HTMLElement>(`[data-tpl="${activeBook.style.templateId}"]`) ?? null;
    animateSharedPill(tplGroupRef.current, tplPillRef.current, btn, tplAnimRef.current, { animate: true, mobileMs: 380 });
  }, [hydrated, activeBook.style.templateId]);

  useLayoutEffect(() => {
    if (!hydrated) return;
    const btn = modeGroupRef.current?.querySelector<HTMLElement>(`[data-mode="${mode}"]`) ?? null;
    animateSharedPill(modeGroupRef.current, modePillRef.current, btn, modeAnimRef.current, { animate: true, mobileMs: 400 });
  }, [hydrated, mode]);

  useLayoutEffect(() => {
    if (!hydrated) return;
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
  }, [hydrated, inspTab]);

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
      setSpread(clamped);
      setPageTurnSignal((s) => ({ trigger, seq: s.seq + 1 }));
    },
    [spread, totalSpreads],
  );

  // 键盘左右翻页 + Ctrl/Cmd+Z 撤销 + Esc 关闭抽屉
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && leftDrawer) {
        setLeftDrawer(null);
        return;
      }
      const el = document.activeElement as HTMLElement | null;
      if (guideOpen || vaultOpen || shelfOpen || importOpen || document.querySelector('dialog[open]')) return;
      const typing = !!el && (el.matches('input, textarea, select') || el.isContentEditable);
      const isUndo = (e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey) && !e.shiftKey;
      if (isUndo && !typing) {
        e.preventDefault();
        void handleUndo();
        return;
      }
      if (typing) return;
      if (e.key === 'ArrowLeft') goSpread(spread - 1, 'keyboard');
      if (e.key === 'ArrowRight') goSpread(spread + 1, 'keyboard');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goSpread, handleUndo, leftDrawer, spread, guideOpen, vaultOpen, shelfOpen, importOpen]);

  const handlePaginationComputed = useCallback(
    (info: {
      totalPhysicalPages: number;
      totalSpreads: number;
      chapterStarts: PaginatedChapterStart[];
      blockLocations: Record<string, BlockLocation[]>;
    }) => {
      setTotalPages(info.totalPhysicalPages);
      setTotalSpreads(info.totalSpreads);
      setChapterStarts(info.chapterStarts);
      setBlockLocations(info.blockLocations);
      setSpread((cur) => Math.min(cur, Math.max(0, info.totalSpreads - 1)));
    },
    [],
  );

  const handleSwitchQuickTemplate = (tplId: TemplateId) => {
    if (activeBook.style.templateId === tplId) return;
    const prevPaper = activeBook.style.paper;
    const template = QUICK_TEMPLATES[tplId];
    const nextStyle = template.create();

    nextStyle.headerFooter.headerEven = activeBook.meta.title;
    // 切换版式时保留用户已选的开本、折页、自定义尺寸与装订方式（仅同步栏数与纸色）
    nextStyle.paper = {
      ...prevPaper,
      paperBgPreview: nextStyle.paper.paperBgPreview,
      columns: tplId === 'dual-column' ? 2 : 1,
    };

    store.updateStyle((s) => {
      Object.assign(s, nextStyle);
    });
    if (activeDecor && activeDecor.assetId.startsWith('builtin:')) {
      store.updateDecorLayer(activeDecor.id, {
        assetId: tplId === 'route-modern' ? 'builtin:route-badge' : 'builtin:botanical',
        zLayer: tplId === 'route-modern' ? 'overlay' : 'underlay',
        opacity: tplId === 'route-modern' ? 0.8 : 0.16,
      });
    }
    notify(`已切换版式：${template.name}`);
  };

  const handleSelectPaperSize = (size: PaperSize) => {
    if (size === activeBook.style.paper.size) return;
    store.updateStyle((s) => {
      s.paper.size = size;
      if (size === 'fold') {
        s.paper.foldPanels = s.paper.foldPanels ?? 3;
        s.paper.foldSheetMm = s.paper.foldSheetMm ?? { width: 297, height: 210 };
      }
      if (size === 'custom') {
        s.paper.customMm = s.paper.customMm ?? { width: 140, height: 210 };
      } else {
        const rec = PAPER_RECOMMENDED_MARGINS[size];
        s.margins.topMm = rec.topMm;
        s.margins.bottomMm = rec.bottomMm;
        s.margins.insideMm = rec.insideMm;
        s.margins.outsideMm = rec.outsideMm;
        s.roles.body.fontSizePt = rec.fontSizePt;
      }
    });
    if (size === 'fold') setSinglePage(false);
    const labelMap: Record<PaperSize, string> = {
      a5: 'A5 (148×210mm)',
      b6: 'B6 (128×182mm)',
      a6: 'A6 (105×148mm)',
      b5: 'B5 (182×257mm)',
      fold: `${activeBook.style.paper.foldPanels ?? 3} 折页展开`,
      custom: '自定义开本',
    };
    notify(`已切换开本：${labelMap[size]}`);
  };

  const toggleSinglePage = () => {
    const views = pageViews(activeBook.style.toc, 1, singlePage);
    const nextViews = pageViews(activeBook.style.toc, 1, !singlePage);
    const visiblePage = spread < views.frontViews
      ? (singlePage ? spread + 1 : 1)
      : Math.min(totalPages, views.frontPages + views.bodyIndex(spread) + (singlePage ? 1 : 2));
    setSpread(nextViews.viewForPage(Math.max(1, visiblePage)));
    setSinglePage(!singlePage);
  };

  const handleUploadLocalFont = async (file?: File) => {
    if (!file) return;
    if (!/\.(ttf|otf)$/i.test(file.name)) {
      notify('请选择 .ttf / .otf 字体文件');
      return;
    }
    if (file.size > 40 * 1024 * 1024) {
      notify('字体文件超过 40MB，请换一个精简字重的版本');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const fontName = readFontFamily(buf);
      const id = `local-${crypto.randomUUID()}`;
      // 连同字体二进制一起入库：刷新页面后重新挂载，导出 PDF 才不会静默回退到内置字体
      const descriptor = {
          id,
          displayName: `${fontName}（本地）`,
          typstFamily: fontName,
          cssClass: id,
          pool: 'user-uploaded' as const,
          note: '仅本机渲染',
          sample: '本地自定义字体已挂载',
      };
      await mountLocalPreviewFont(descriptor, buf);
      await store.addLocalFont(descriptor, buf);
      await registerLocalFontBuffer(buf);
      store.updateRole(activeRole, { fontId: id });
      notify(`已挂载本地字体：${fontName}（已存入本机，刷新后仍可用）`);
    } catch (err) {
      notify(`字体挂载失败：${err instanceof Error ? err.message : '文件可能不是有效的字体'}`);
    }
  };

  // 支持一次批量导入多张装饰图或满幅背景铺底图（统一走 DecorationLayer 逻辑，可自由拖拽/缩放/旋转）
  const handleUploadDecorImages = async (files: FileList | null, asBackground = false) => {
    if (!files || files.length === 0) return;
    const ALLOWED_IMAGE = /^image\/(png|jpeg|webp|gif|svg\+xml)$/;
    const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
    let lastCreatedId: string | null = null;
    const baseCount = activeBook.decorLayers.length;
    let skipped = 0;
    let created = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!ALLOWED_IMAGE.test(file.type) || file.size > MAX_IMAGE_BYTES) {
        skipped += 1;
        continue;
      }
      const now = Date.now() + i;
      const assetId = `img-${now}-${Math.random().toString(36).slice(2, 5)}`;
      const layerId = `decor-${now}-${Math.random().toString(36).slice(2, 5)}`;
      const safeBlob: Blob =
        file.type === 'image/svg+xml'
          ? new Blob([sanitizeSvgMarkup(await file.text())], { type: 'image/svg+xml' })
          : file;
      const objectUrl = URL.createObjectURL(safeBlob);

      try {
        const image = new Image();
        image.src = objectUrl;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 32_000_000) {
          throw new Error('图片尺寸超过 3200 万像素');
        }
        await db.assets.put({
          id: assetId,
          name: file.name,
          mimeType: file.type || 'image/png',
          kind: 'image',
          blob: safeBlob,
          width: image.naturalWidth,
          height: image.naturalHeight,
          createdAt: now,
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        notify(
          `装饰图没有存进本地库：${
            err instanceof Error && /quota/i.test(err.message)
              ? '浏览器本地空间不足，请先导出备份并清理不用的图片'
              : '写入失败'
          }`,
        );
        break;
      }

      setDecorUploadUrls((prev) => ({ ...prev, [assetId]: trackObjectUrl(objectUrl) }));
      const fullBgWidthMm = Math.round(
        grid.isFold
          ? (activeBook.style.paper.foldSheetMm?.width ?? 297) + grid.bleedMm * 2
          : grid.sheetWidthMm,
      );
      store.addDecorLayer(
        asBackground
          ? {
              id: layerId,
              name: `背景 · ${file.name.replace(/\.[^.]+$/, '')}`,
              assetId,
              visible: true,
              locked: false,
              zLayer: 'underlay',
              zIndex: 0,
              xPct: 0,
              yPct: 0,
              sizeMm: Math.max(80, Math.min(420, fullBgWidthMm)),
              rotationDeg: 0,
              opacity: 0.35,
              scope: {
                masterClasses: ['front-toc', 'chapter-opener', 'body-even', 'body-odd', 'special-page', 'back-matter'],
              },
            }
          : {
              id: layerId,
              name: file.name.replace(/\.[^.]+$/, ''),
              assetId,
              visible: true,
              locked: false,
              zLayer: 'overlay',
              zIndex: baseCount + created + 1,
              xPct: Math.min(72, 18 + ((baseCount + created) % 5) * 12),
              yPct: Math.min(74, 14 + ((baseCount + created) % 4) * 14),
              sizeMm: 30,
              rotationDeg: 0,
              opacity: 0.78,
              scope: { masterClasses: ['chapter-opener', 'body-odd'] },
            },
      );
      lastCreatedId = layerId;
      created += 1;
    }

    if (lastCreatedId) setActiveDecorId(lastCreatedId);
    store.setMode('decor');
    setInspTab('decor');
    const skipNote = skipped > 0 ? `，已跳过 ${skipped} 个不支持或超过 12MB 的文件` : '';
    if (created > 0) {
      notify(`已新增 ${created} 张装饰图，可直接在书页拖拽移动或拉右下角缩放${skipNote}`);
    } else if (skipped > 0) {
      notify(`没有可用的图片：仅支持 PNG / JPG / WebP / GIF / SVG，且单个不超过 12MB`);
    }
  };

  const handleSubmitIllustration = async (draft: IllustrationDraft) => {
    if (!illustrationTarget) return;
    const { chapterId, blockId, afterBlockId } = illustrationTarget;
    let assetId = draft.assetId;

    if (draft.file) {
      const file = draft.file;
      const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
      const ALLOWED_IMAGE = /^image\/(png|jpe?g|webp|svg\+xml)$/i;
      if (!ALLOWED_IMAGE.test(file.type) || file.size > MAX_IMAGE_BYTES) {
        throw new Error('仅支持 15MB 以内的 PNG / JPG / WebP / SVG 图片');
      }
      const now = Date.now();
      const newAssetId = `illu-${now}-${Math.random().toString(36).slice(2, 5)}`;
      const safeBlob: Blob =
        file.type === 'image/svg+xml'
          ? new Blob([sanitizeSvgMarkup(await file.text())], { type: 'image/svg+xml' })
          : file;
      const objectUrl = URL.createObjectURL(safeBlob);
      try {
        const image = new Image();
        image.src = objectUrl;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 32_000_000) {
          throw new Error('图片尺寸超过 3200 万像素');
        }
        await db.assets.put({
          id: newAssetId,
          name: file.name,
          mimeType: file.type || 'image/png',
          kind: 'image',
          blob: safeBlob,
          width: image.naturalWidth,
          height: image.naturalHeight,
          createdAt: now,
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        throw err instanceof Error ? err : new Error('写入本地图库失败');
      }
      setDecorUploadUrls((prev) => ({ ...prev, [newAssetId]: trackObjectUrl(objectUrl) }));
      assetId = newAssetId;
    }

    const curBlocks = [...(blocksMap[chapterId] ?? [])];
    const nextBlock: ContentBlock = {
      id: blockId ?? `img-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      type: 'image',
      raw: '',
      assetId,
      widthPercent: draft.widthPercent,
      fullPage: draft.fullPage,
      ...(draft.caption ? { caption: draft.caption } : {}),
      ...(draft.artist ? { artist: draft.artist } : {}),
    };

    if (blockId) {
      const idx = curBlocks.findIndex((b) => b.id === blockId);
      if (idx >= 0) curBlocks[idx] = nextBlock;
      else curBlocks.push(nextBlock);
    } else if (afterBlockId) {
      const idx = curBlocks.findIndex((b) => b.id === afterBlockId);
      if (idx >= 0) curBlocks.splice(idx + 1, 0, nextBlock);
      else curBlocks.push(nextBlock);
    } else if (draft.position === 'start') {
      curBlocks.unshift(nextBlock);
    } else {
      curBlocks.push(nextBlock);
    }
    store.setChapterBlocks(chapterId, curBlocks);
    if (draft.file && draft.assetId && draft.assetId !== assetId) {
      void store.cleanupOrphanAssets();
    }
    notify(blockId ? '已更新插图设置' : draft.fullPage ? '已插入轻小说独立插图页' : '已插入文内插图');
  };

  const auditIssueKey = (issue: (typeof locatedIssues)[number]) =>
    JSON.stringify([issue.chapterId, issue.blockId, issue.ruleCode, issue.offset]);

  // 点击检查条目：跳转至对应页、切到改文字模式并闪烁定位该段
  const handleJumpToIssue = (iss: (typeof locatedIssues)[number]) => {
    setSelectedAuditIssue(auditIssueKey(iss));
    store.setActiveChapter(iss.chapterId);
    store.setMode('text');
    if (typeof iss.spreadIndex === 'number') {
      goSpread(iss.spreadIndex, 'pointer');
    }
    setHighlightBlockSignal((prev) => ({ blockId: iss.blockId, sliceStart: iss.sliceStart, seq: (prev?.seq ?? 0) + 1 }));
    notify(`已定位至「${iss.chapterTitle}」${iss.pageNumber ? `第 ${iss.pageNumber} 页` : ''}`);
  };

  const auditIndex = locatedIssues.findIndex((issue) =>
    auditIssueKey(issue) === selectedAuditIssue,
  );
  const batchFixCount = locatedIssues.filter((issue) => issue.batchSafe).length;
  const handleBatchFix = async () => {
    setFixingPunctuation(true);
    try {
      const changed = await store.fixBookPunctuation();
      notify(`已批量修复 ${changed} 段的标点或空格`);
    } catch {
      notify('保存失败，批量修复未写入');
    } finally {
      setFixingPunctuation(false);
    }
  };

  // 单条检查问题一键修复
  const handleQuickFixIssue = (iss: (typeof locatedIssues)[number]) => {
    if (iss.after === iss.before) return;
    const chBlocks = [...(blocksMap[iss.chapterId] ?? [])];
    const idx = chBlocks.findIndex((b) => b.id === iss.blockId);
    if (idx < 0 || chBlocks[idx].raw !== iss.before) return;
    chBlocks[idx] = { ...chBlocks[idx], raw: iss.after };
    store.setChapterBlocks(iss.chapterId, chBlocks);
    notify(`已修复 ${iss.ruleCode}`);
  };

  // 切换装订方式：同步推荐安全订口并自动亮起出血与装订安全线
  const handleChangeBinding = (nextBinding: BindingType) => {
    const prevMin = BINDING_MIN_INSIDE_MM[activeBook.style.paper.binding];
    const nextMin = BINDING_MIN_INSIDE_MM[nextBinding];
    store.updateStyle((s) => {
      s.paper.binding = nextBinding;
      if (s.margins.insideMm < nextMin || s.margins.insideMm === prevMin) {
        s.margins.insideMm = nextMin;
      }
    });
    if (!showGuides) store.toggleGuides();
    const desc =
      nextBinding === 'saddle-stitch'
        ? `骑马钉：中缝无内侧出血，订口安全线更新为 ${nextMin}mm`
        : nextBinding === 'smyth-sewn'
          ? `锁线装：平摊浅吃口，订口安全线更新为 ${nextMin}mm`
          : `胶装：中缝含铣背吃口，订口安全线更新为 ${nextMin}mm`;
    notify(desc);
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

  const captureExport = () => {
    // Text and metadata inputs commit on blur, including when export is triggered by keyboard.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const current = usePressStore.getState();
    const book = current.books.find((item) => item.id === current.activeBookId);
    if (!book) throw new Error('当前书稿尚未打开');
    return {
      book,
      blocks: current.blocksMap,
      fontNames: Object.fromEntries(current.customFonts.map((font) => [font.id, font.typstFamily])),
    };
  };

  const buildDecorExportAssets = async (
    book: BookProject,
    blocks: Record<string, ContentBlock[]>,
  ) => {
    const shadowFiles: Record<string, Uint8Array> = {};
    const decorFileMap: Record<string, string> = {};
    const zipBlobs: Record<string, { ext: string; bytes: Uint8Array }> = {};
    const blockImageMap: Record<string, string> = {};
    const blockImageBlobs: Record<string, { ext: string; bytes: Uint8Array }> = {};

    for (const layer of book.decorLayers) {
      if (!layer.visible) continue;
      if (layer.assetId.startsWith('builtin:')) continue;
      const url = decorUploadUrls[layer.assetId];
      if (!url) throw new Error(`缺少装饰素材「${layer.id}」`);
      const pngBytes = await rasterizeImageWithOpacity(url, layer.opacity);
      if (!pngBytes) throw new Error(`装饰素材「${layer.id}」无法转换为印刷图片`);
      const relPath = `decor/${layer.id}.png`;
      shadowFiles[`/${relPath}`] = pngBytes;
      decorFileMap[layer.id] = relPath;
      zipBlobs[layer.id] = { ext: 'png', bytes: pngBytes };
    }

    for (const chId of book.chapterOrder) {
      for (const blk of blocks[chId] ?? []) {
        if (blk.type !== 'image') continue;
        const label = '「' + book.chapters[chId].title + '」的插图「' + (blk.caption || blk.id) + '」';
        const url = blk.assetId && decorUploadUrls[blk.assetId];
        if (!url) throw new Error(label + '缺少图片，请重新选择素材');
        const pngBytes = await rasterizeImageWithOpacity(url, 1);
        if (!pngBytes) throw new Error(label + '无法解码');
        const relPath = `images/${blk.id}.png`;
        shadowFiles[`/${relPath}`] = pngBytes;
        blockImageMap[blk.id] = relPath;
        blockImageBlobs[blk.id] = { ext: 'png', bytes: pngBytes };
      }
    }
    return { shadowFiles, decorFileMap, zipBlobs, blockImageMap, blockImageBlobs };
  };

  const handleExportTypZip = async () => {
    try {
      const { book, blocks, fontNames } = captureExport();
      const { zipBlobs, blockImageBlobs } = await buildDecorExportAssets(book, blocks);
      await exportTypstProjectZip(book, blocks, true, zipBlobs, fontNames, blockImageBlobs);
      notify('已导出含装饰图的 .typ 源码工程包');
    } catch (err) {
      notify(`导出源码包失败：${err instanceof Error ? err.message : '未知错误'}`);
    }
  };

  const handleExportPdf = async (fromCanvas = false) => {
    setCompilingPdf(true);
    setCompilingMsg('准备装饰资源与内置字体…');
    try {
      const { book, blocks, fontNames } = captureExport();
      const usedFontIds = Array.from(new Set(Object.values(book.style.roles).map((role) => role.fontId)));
      const { loadedFamilies, failedLabels: fallbackFonts } = await ensureBuiltinFontsLoaded(
        usedFontIds,
        (m) => setCompilingMsg(m),
      );
      const { shadowFiles, decorFileMap, blockImageMap } = await buildDecorExportAssets(book, blocks);
      const typSource = generateTypstSource(book, blocks, {
        includeBleed: true,
        customFontNames: { ...loadedFamilies, ...fontNames },
        decorFileMap,
        blockImageMap,
      });
      const pdfBytes = await compileTypstToPdf(typSource, {
        shadowFiles,
        onProgress: (m) => setCompilingMsg(m),
      });
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      const views = pageViews(book.style.toc, grid.foldPanels, singlePage);
      const initialPage = fromCanvas && !grid.isFold && spread >= views.frontViews
        ? views.frontPages + views.bodyIndex(spread) + 1 : 1;
      setPdfProof({
        book, blocks, initialPage,
        blob: new Blob([copy], { type: 'application/pdf' }),
        filename: `${sanitizeFilename(book.meta.title, 'book')}-print.pdf`,
      });
      if (fallbackFonts.length > 0) {
        notify(`未能在线拉取 ${fallbackFonts.join('、')}，本次已回退为默认宋体；可挂载本地 .ttf/.otf 离线使用`);
      }
    } catch (err) {
      notify(`PDF 编译失败（可先点 .typ 导出源码包）：${err instanceof Error ? err.message : ''}`);
    } finally {
      setCompilingPdf(false);
      setCompilingMsg('');
    }
  };

  /** 导出工程备份：书稿 + 全部章节块 + 模板 + 装饰资源，换电脑时靠它搬回原样 */
  const handleBackup = async () => {
    try {
      const current = usePressStore.getState();
      await exportProjectBackup(
        [...current.books, ...current.trashedBooks], current.activeBookId,
        current.blocksMap, current.templates, current.customFonts, current.pendingChapterRows(),
      );
      notify('已导出工程备份，请保存好这个 .zip');
    } catch (err) {
      notify(`导出备份失败：${err instanceof Error ? err.message : '未知错误'}`);
    }
  };

  const handleRestore = async (file: File) => {
    const result = await importProjectBackup(file);
    await store.hydrate();
    clearLocalCompilerFonts();
    clearLocalPreviewFonts();
    // 备份里带着字体二进制：恢复后立刻重新挂载，避免导出 PDF 时字形变了
    const fonts = await store.loadLocalFonts();
    for (const item of fonts) {
      try {
        await mountLocalPreviewFont(item.descriptor, item.bytes);
        await registerLocalFontBuffer(item.bytes);
      } catch {
        // 单个字体损坏不影响其余素材
      }
    }
    const imageRows = await db.assets
      .where('kind')
      .equals('image')
      .toArray()
      .catch(() => []);
    for (const url of objectUrlsRef.current.splice(0)) URL.revokeObjectURL(url);
    const map: Record<string, string> = {};
    for (const row of imageRows) map[row.id] = trackObjectUrl(URL.createObjectURL(row.blob));
    setDecorUploadUrls(map);
    await store.cleanupOrphanAssets();
    notify(`已恢复 ${result.books.length} 本书、${result.assetCount} 个素材`);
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

  const hasUnsafeDecor = activeBook.decorLayers.some(
    (layer) =>
      layer.visible &&
      !(layer.zLayer === 'underlay' && layer.sizeMm >= 120) &&
      (layer.xPct < 5 || layer.xPct > 84 || layer.yPct < 5 || layer.yPct > 86),
  );
  const printedPages = !grid.isFold && printed?.book === activeBook && printed.blocks === blocksMap
    ? printed.count : undefined;
  const printSpec = useMemo(
    () => evaluatePrintSpec(activeBook.style, printedPages ?? totalPages),
    [activeBook.style, totalPages, printedPages],
  );
  const hasRedAudit =
    grid.insideUnsafe ||
    hasUnsafeDecor ||
    printSpec.issues.some((issue) => issue.severity === 'error') ||
    locatedIssues.some((issue) => issue.severity === 'error');
  const hasYellowAudit =
    locatedIssues.length > 0 ||
    grid.outsideUnsafe ||
    grid.lineDenseWarning ||
    printSpec.issues.some((issue) => issue.severity === 'warning');

  if (!hydrated) {
    return <main className="grid min-h-screen place-items-center text-stone-600" role="status">正在打开本地书架…</main>;
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f3ef] text-[#1c1b19]">
      {/* 极简顶栏 */}
      <header className="min-h-12 bg-white border-b border-stone-200 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 sticky top-0 z-40">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            data-tour="shelf"
            onClick={() => setShelfOpen(true)}
            className="px-2.5 py-1 rounded-md border border-stone-200 hover:bg-stone-100 text-xs font-medium flex items-center gap-1.5 shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>书架 ({books.length})</span>
          </button>

          <div className="flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50/80 p-0.5 text-xs shrink-0">
            <button
              data-tour="outline"
              onClick={() => setLeftDrawer((d) => (d === 'outline' ? null : 'outline'))}
              className={`px-2 py-0.5 rounded transition ${
                leftDrawer === 'outline' ? 'bg-white text-stone-900 font-medium shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              目录
            </button>
            <button
              onClick={() => setLeftDrawer((d) => (d === 'audit' ? null : 'audit'))}
              className={`px-2 py-0.5 rounded transition flex items-center gap-1 ${
                leftDrawer === 'audit' ? 'bg-white text-stone-900 font-medium shadow-2xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {(hasRedAudit || hasYellowAudit) && (
                <span className={`w-1.5 h-1.5 rounded-full ${hasRedAudit ? 'bg-red-500' : 'bg-amber-500'}`} />
              )}
              <span>检查</span>
            </button>
          </div>

          <button
            onClick={() => void handleUndo()}
            disabled={undoStack.length === 0}
            title="撤销上一步（Ctrl/Cmd+Z）"
            aria-label="撤销上一步"
            className="px-2 py-1 rounded-md border border-stone-200 hover:bg-stone-100 text-xs text-stone-600 disabled:opacity-35 disabled:hover:bg-transparent flex items-center gap-1 shrink-0"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          {/* 共用滑动胶囊 · 快速模板切换 */}
          <div
            ref={tplGroupRef}
            role="tablist"
            aria-label="基础风格"
            className="pill-group flex items-center gap-0.5 p-0.5 rounded-full bg-stone-100 border border-stone-200 text-xs shrink-0"
          >
            <div ref={tplPillRef} className="shared-pill rounded-full bg-stone-900" aria-hidden="true" />
            {(Object.keys(QUICK_TEMPLATES) as TemplateId[]).map((id) => {
              const on = activeBook.style.templateId === id;
              return (
                <button
                  key={id}
                  data-tpl={id}
                  aria-pressed={on}
                  onClick={() => handleSwitchQuickTemplate(id)}
                  className={`px-2.5 py-1 rounded-full whitespace-nowrap transition-colors duration-150 ${
                    on ? 'text-white font-medium' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {QUICK_TEMPLATES[id].name}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => store.toggleAnthology(!activeBook.isAnthology)}
            aria-pressed={activeBook.isAnthology}
            title="切换个人志与合志"
            className={`flex text-xs px-2 py-0.5 rounded-full border transition items-center gap-1 shrink-0 ${
              activeBook.isAnthology
                ? 'bg-violet-50 border-violet-300 text-violet-700 font-medium'
                : 'border-stone-200 text-stone-500 hover:text-stone-900'
            }`}
          >
            <Users className="w-3 h-3" />
            <span>{activeBook.isAnthology ? '合志' : '个人志'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span
            title={
              saveState === 'error'
                ? saveError
                : '书稿实时写入本机浏览器 IndexedDB'
            }
            className={`px-2 py-1 rounded-full border text-[11px] flex items-center gap-1 shrink-0 ${
              saveState === 'error'
                ? 'border-red-300 bg-red-50 text-red-700'
                : saveState === 'saving'
                  ? 'border-stone-200 text-stone-500'
                  : 'border-stone-200 text-stone-500'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                saveState === 'error' ? 'bg-red-500' : saveState === 'saving' ? 'bg-amber-400' : 'bg-emerald-500'
              }`}
            />
            {saveState === 'error' ? '未保存' : saveState === 'saving' ? '保存中…' : '已保存到本机'}
          </span>

          <button
            data-tour="import"
            onClick={() => setImportOpen(true)}
            className="px-2.5 py-1 rounded-md border border-stone-900 text-stone-900 hover:bg-stone-100 font-medium flex items-center gap-1"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>导入稿件</span>
          </button>

          {!grid.isFold && (
            <button
              onClick={toggleSinglePage}
              className={`px-2.5 py-1 rounded-md transition ${singlePage ? 'bg-stone-200 text-stone-900 font-medium' : 'hover:bg-stone-100 text-stone-600'}`}
            >
              {singlePage ? '恢复对页' : '单页放大'}
            </button>
          )}

          <button
            onClick={() => store.toggleGuides()}
            className={`px-2.5 py-1 rounded-md transition flex items-center gap-1 ${showGuides ? 'bg-stone-200 text-stone-900 font-medium' : 'hover:bg-stone-100 text-stone-600'}`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>出血框</span>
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
            title="新手引导与 Markdown 语法说明"
            className="px-2 py-1 rounded-md hover:bg-stone-100 text-stone-500 hover:text-stone-900 flex items-center gap-1"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>引导</span>
          </button>

          <button
            onClick={() => void handleExportTypZip()}
            className="px-2 py-1 rounded-md border border-stone-200 hover:bg-stone-100 flex items-center gap-1"
          >
            <FileArchive className="w-3.5 h-3.5" />
            <span>.typ</span>
          </button>

          <button
            data-tour="export"
            onClick={() => void handleExportPdf()}
            disabled={compilingPdf}
            title={compilingMsg || '生成并查看送印校样'}
            className="px-3 py-1 rounded-md bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-50 font-medium flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{compilingPdf ? (compilingMsg || '编译中…') : 'PDF 校样与导出'}</span>
          </button>
        </div>
      </header>

      {/* 本地库读取/写盘失败：必须显性提示，不能让用户以为已经保存 */}
      {(hydrateError || saveState === 'error') && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <div>
              <div className="font-medium">
                {hydrateError ? '本地书架读取失败' : '最近的修改没有存进本地库'}
              </div>
              <div className="text-red-700">{hydrateError || saveError}</div>
              <div className="text-red-600 mt-0.5">
                在问题解决前请先「书架 → 导出备份」，避免继续编辑导致内容丢失。
              </div>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            {!hydrateError && (
              <button onClick={store.retryActiveSave} className="px-2 py-1 rounded border border-red-300 bg-white">
                重试保存
              </button>
            )}
            <button onClick={() => setShelfOpen(true)} className="px-2 py-1 rounded border border-red-300 bg-white">
              打开书架
            </button>
          </div>
        </div>
      )}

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
            <div className="flex items-center justify-between pb-2 border-b border-stone-200 gap-2">
              <div className="flex items-center gap-1 rounded-md bg-stone-100 p-0.5 text-xs">
                <button
                  onClick={() => setLeftDrawer('outline')}
                  className={`px-2.5 py-1 rounded transition ${
                    leftDrawer === 'outline' ? 'bg-white text-stone-900 font-medium shadow-2xs' : 'text-stone-500 hover:text-stone-900'
                  }`}
                >
                  目录与书名
                </button>
                <button
                  onClick={() => setLeftDrawer('audit')}
                  className={`px-2.5 py-1 rounded transition flex items-center gap-1 ${
                    leftDrawer === 'audit' ? 'bg-white text-stone-900 font-medium shadow-2xs' : 'text-stone-500 hover:text-stone-900'
                  }`}
                >
                  {(hasRedAudit || hasYellowAudit) && (
                    <span className={`w-1.5 h-1.5 rounded-full ${hasRedAudit ? 'bg-red-500' : 'bg-amber-500'}`} />
                  )}
                  <span>印前检查</span>
                </button>
              </div>
              <button onClick={() => setLeftDrawer(null)} className="text-xs text-stone-500 hover:text-stone-900">
                收起
              </button>
            </div>

            {leftDrawer === 'outline' ? (
              <div className="space-y-1.5 text-xs overflow-y-auto flex-1">
                <label className="block rounded-lg border border-stone-200 bg-stone-50 p-2.5">
                  <span className="mb-1 block font-medium text-stone-700">书名</span>
                  <input
                    key={`${activeBook.id}:title:${activeBook.meta.title}`}
                    defaultValue={activeBook.meta.title}
                    onBlur={(e) => {
                      const title = e.currentTarget.value.trim();
                      e.currentTarget.value = title || activeBook.meta.title;
                      if (title && title !== activeBook.meta.title) {
                        const prevTitle = activeBook.meta.title;
                        store.updateBookMeta({ title });
                        if (activeBook.style.headerFooter.headerEven === prevTitle) {
                          store.updateStyle((s) => {
                            s.headerFooter.headerEven = title;
                          });
                        }
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                    }}
                    className="w-full rounded border border-stone-200 bg-white px-2 py-1"
                  />
                </label>
                <label className="block rounded-lg border border-stone-200 bg-stone-50 p-2.5">
                  <span className="mb-1 block font-medium text-stone-700">
                    {activeBook.isAnthology ? '全书署名（编者）' : '全书作者'}
                  </span>
                  <input
                    key={`${activeBook.id}:${activeBook.meta.author}`}
                    defaultValue={activeBook.meta.author}
                    onBlur={(e) => {
                      const author = e.currentTarget.value.trim();
                      if (author !== activeBook.meta.author) store.updateBookMeta({ author });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                    }}
                    className="w-full rounded border border-stone-200 bg-white px-2 py-1"
                  />
                </label>
                {!activeBook.isAnthology && (
                  <label className="flex items-center gap-2 px-2 py-1.5 text-stone-700">
                    <input type="checkbox" className="accent-stone-900"
                      checked={activeBook.meta.hidePersonalByline ?? false}
                      onChange={(e) => store.updateBookMeta({ hidePersonalByline: e.target.checked })} />
                    隐藏章首作者署名
                  </label>
                )}
                <div className="text-[11px] text-stone-400 px-1">按住左侧手柄可拖动章节顺序，支持随时删除或新建</div>

                {!grid.isFold && activeBook.style.toc.enabled && <button
                  onClick={() => goSpread(0, 'pointer')}
                  className={`w-full text-left px-2.5 py-2 rounded-md flex items-center justify-between transition ${
                    spread === 0 ? 'bg-stone-100 font-medium' : 'hover:bg-stone-50 text-stone-600'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    {activeBook.style.toc.versoBlank ? '目录与留白页' : '目录页'}
                  </span>
                  <span className="font-mono text-[11px] text-stone-400">{activeBook.style.toc.versoBlank ? 'p.1–2' : 'p.1'}</span>
                </button>}

                {activeBook.chapterOrder.map((chId, chIdx) => {
                  const ch = activeBook.chapters[chId];
                  if (!ch) return null;
                  const startInfo = chapterStarts.find((s) => s.chapterId === chId);
                  const pageNum = startInfo?.pageNumber;
                  const targetSpread = startInfo?.spreadIndex ?? 0;
                  const linked = getChapterLinkedMasterClasses(ch, activeBook.decorLayers);
                  const isDropTarget = dropChapterIdx === chIdx && dragChapterIdx !== null && dragChapterIdx !== chIdx;

                  return (
                    <div
                      key={chId}
                      draggable
                      onDragStart={() => setDragChapterIdx(chIdx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dropChapterIdx !== chIdx) setDropChapterIdx(chIdx);
                      }}
                      onDragLeave={() => {
                        if (dropChapterIdx === chIdx) setDropChapterIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragChapterIdx !== null && dragChapterIdx !== chIdx) {
                          store.reorderChapters(dragChapterIdx, chIdx);
                          notify('已调整章节顺序并自动重排页码');
                        }
                        setDragChapterIdx(null);
                        setDropChapterIdx(null);
                      }}
                      onDragEnd={() => {
                        setDragChapterIdx(null);
                        setDropChapterIdx(null);
                      }}
                      className={`group rounded-md flex items-center gap-1 pr-1.5 transition border ${
                        isDropTarget
                          ? 'border-stone-900 bg-stone-100'
                          : spread === targetSpread
                            ? 'border-transparent bg-stone-100 font-medium'
                            : 'border-transparent hover:bg-stone-50 text-stone-600'
                      }`}
                    >
                      <span
                        title="按住拖动排序"
                        className="pl-1.5 py-2 text-stone-300 group-hover:text-stone-500 cursor-grab active:cursor-grabbing shrink-0"
                      >
                        <GripVertical className="w-3.5 h-3.5" />
                      </span>
                      <button
                        onClick={() => {
                          store.setActiveChapter(chId);
                          goSpread(targetSpread, 'pointer');
                        }}
                        className="flex-1 min-w-0 text-left py-2 flex items-center justify-between gap-1.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate">
                            {ch.number ? <span className="text-stone-400 mr-1 text-[10px]">{ch.number}</span> : null}
                            {ch.title}
                          </div>
                          {activeBook.isAnthology && ch.author && (
                            <div className="text-[10px] text-stone-500">文 / {ch.author}</div>
                          )}
                          <div className="text-[10px] text-stone-500">
                            {wordCounts.byChapter.get(chId)?.toLocaleString('zh-CN')} 字
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {linked.map((mc) => (
                            <span
                              key={mc}
                              title={`已启用装饰：${PAGE_MASTER_META[mc].label}`}
                              className={`w-2 h-2 rounded-full ${PAGE_MASTER_META[mc].dotClass}`}
                            />
                          ))}
                          <span className="font-mono text-[11px] text-stone-400">p.{pageNum ?? '…'}</span>
                        </div>
                      </button>
                      {activeBook.chapterOrder.length > 1 && (
                        <button
                          onClick={() => setPendingDeleteChapter({ id: chId, title: ch.title })}
                          title="删除此章节"
                          className="p-1 rounded text-stone-300 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}

                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => {
                      void store.addChapter().then((newId) => {
                        if (newId) notify('已新建章节，切至「改文字」即可撰写');
                      });
                    }}
                    className="py-1.5 rounded-md border border-dashed border-stone-300 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center gap-1 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>新建章节</span>
                  </button>
                  <button
                    onClick={() => {
                      const targetCh = activeChapterId || activeBook.chapterOrder[0];
                      if (targetCh) setIllustrationTarget({ chapterId: targetCh });
                    }}
                    title="在当前章节插入轻小说式独立插图页或文内插图"
                    className="py-1.5 rounded-md border border-dashed border-stone-300 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center gap-1 transition"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>插入插图页</span>
                  </button>
                </div>

                {activeChapter && (
                  <ChapterDetails key={activeChapter.id} chapter={activeChapter}
                    anthology={activeBook.isAnthology}
                    onUpdate={(patch) => store.updateChapterMeta(activeChapter.id, patch)} />
                )}

                {activeChapter && (() => {
                  const chBlocks = blocksMap[activeChapter.id] ?? [];
                  const chImages = chBlocks.filter((b) => b.type === 'image');
                  if (chImages.length === 0) return null;
                  return (
                    <div className="mt-2 rounded-lg border border-stone-200 bg-stone-50 p-2 space-y-1.5">
                      <div className="text-[11px] font-medium text-stone-700">
                        本章插图 ({chImages.length})
                      </div>
                      {chImages.map((imgBlk, i) => {
                        const loc = blockLocations[imgBlk.id]?.[0];
                        const thumb = imgBlk.assetId ? decorUploadUrls[imgBlk.assetId] : undefined;
                        return (
                          <div
                            key={imgBlk.id}
                            className="flex items-center gap-1.5 px-1.5 py-1 rounded bg-white border border-stone-200 text-[11px]"
                          >
                            {thumb ? (
                              <img src={thumb} alt="" className="w-6 h-6 rounded object-cover shrink-0 border border-stone-200" />
                            ) : (
                              <span className="w-6 h-6 rounded bg-stone-100 flex items-center justify-center text-[10px] text-stone-400 shrink-0">图</span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (loc) goSpread(loc.spreadIndex, 'pointer');
                              }}
                              className="flex-1 min-w-0 text-left hover:text-stone-900"
                              title="跳转到此插图所在页"
                            >
                              <div className="truncate font-medium text-stone-700">
                                {imgBlk.caption || `插图 ${i + 1}`}
                              </div>
                              <div className="text-[10px] text-stone-400 truncate">
                                {imgBlk.fullPage ? '独立页' : '文内'}
                                {loc ? ` · p.${loc.pageNumber}` : ''}
                                {imgBlk.artist ? ` · ${imgBlk.artist}` : ''}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => setIllustrationTarget({ chapterId: activeChapter.id, blockId: imgBlk.id })}
                              className="px-1.5 py-0.5 rounded border border-stone-200 text-[10px] text-stone-600 hover:bg-stone-100 shrink-0"
                            >
                              改
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                store.setChapterBlocks(
                                  activeChapter.id,
                                  chBlocks.filter((b) => b.id !== imgBlk.id),
                                );
                                void store.cleanupOrphanAssets();
                                notify('已移除插图（可用 Ctrl+Z 撤销）');
                              }}
                              title="移除插图"
                              className="p-0.5 rounded text-stone-400 hover:text-red-600 shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <AuditPanel
                grid={grid}
                insideMm={activeBook.style.margins.insideMm}
                hasUnsafeDecor={hasUnsafeDecor}
                printIssues={printSpec.issues}
                locatedIssues={locatedIssues}
                auditIssueKey={auditIssueKey}
                selectedAuditIssue={selectedAuditIssue}
                auditIndex={auditIndex}
                batchFixCount={batchFixCount}
                fixingPunctuation={fixingPunctuation}
                handleJumpToIssue={handleJumpToIssue}
                handleBatchFix={handleBatchFix}
                handleQuickFixIssue={handleQuickFixIssue}
                onOpenLayout={() => {
                  setInspTab('layout');
                  if (!showGuides) store.toggleGuides();
                }}
                onOpenDecoration={() => {
                  store.setMode('decor');
                  setInspTab('decor');
                }}
              />
            )}
          </aside>
        )}

        {/* 中央画布：4 档互斥编辑模式（共用滑动胶囊）+ 完整交互双页舞台 */}
        <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-center gap-2.5">
            <div
              ref={modeGroupRef}
              data-tour="modes"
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
            <button className="rounded-full border border-stone-400 px-3 py-1 text-xs"
              disabled={compilingPdf} onClick={() => void handleExportPdf(true)}>精确预览</button>
            <span className="text-xs text-stone-500">{EDIT_MODES.find((m) => m.id === mode)?.hint}</span>
            <output aria-label="全书字数" className="text-xs tabular-nums text-stone-600"
              title="正文与书信：汉字逐字计算，其他连续字母或数字按词计算。">
              全书 {wordCounts.total.toLocaleString('zh-CN')} 字
            </output>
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
            highlightBlockSignal={highlightBlockSignal}
            activeDecorId={activeDecor?.id ?? null}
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
            onSelectDecor={(layerId) => {
              setActiveDecorId(layerId);
              setInspTab('decor');
            }}
            onUpdateDecorPos={(layerId, xPct, yPct) => store.updateDecorLayer(layerId, { xPct, yPct })}
            onUpdateDecorSize={(layerId, sizeMm) => store.updateDecorLayer(layerId, { sizeMm })}
            onEditIllustration={(chapterId, blockId) => setIllustrationTarget({ chapterId, blockId })}
            onInsertIllustrationAfter={(chapterId, afterBlockId) =>
              setIllustrationTarget({ chapterId, afterBlockId })
            }
            onToast={notify}
          />
        </main>

        {/* 右侧全参数微调栏（4 Tab 共用滑动胶囊） */}
        <aside
          data-tour="inspector"
          className="w-full lg:w-[316px] bg-white border-t lg:border-t-0 lg:border-l border-stone-200 p-4 flex flex-col gap-3.5 shrink-0 overflow-y-auto overflow-x-hidden text-xs"
        >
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
                {/* 开本与 N 折页选择 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-stone-500 font-medium">开本与格式</span>
                    <span className="font-mono text-[11px] text-stone-400">
                      {grid.isFold
                        ? `${grid.foldPanels}折 · 单折 ${grid.trimWidthMm}×${grid.trimHeightMm}mm`
                        : `${grid.trimWidthMm}×${grid.trimHeightMm}mm`}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      ['a5', 'A5 标准'],
                      ['b6', 'B6 文库'],
                      ['a6', 'A6 口袋'],
                      ['b5', 'B5 大开'],
                      ['fold', 'N 折页'],
                      ['custom', '自定义'],
                    ] as const).map(([sz, lbl]) => {
                      const on = activeBook.style.paper.size === sz;
                      return (
                        <button
                          key={sz}
                          onClick={() => handleSelectPaperSize(sz)}
                          className={`py-1.5 px-1.5 rounded-md border text-center transition ${
                            on
                              ? 'bg-stone-900 text-white border-stone-900 font-medium'
                              : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-400'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>

                  {/* 无料折页紧凑入口：完整配置移至独立双栏弹窗，不撑长右侧栏 */}
                  {activeBook.style.paper.size === 'fold' && (
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 flex items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0">
                        <div className="font-medium text-stone-800 truncate">
                          {activeBook.style.paper.foldKind === 'tri-roll'
                            ? '包心三折页（卷折）'
                            : `等宽风琴 ${activeBook.style.paper.foldPanels ?? 3} 折`}
                        </div>
                        <div className="text-[10px] font-mono text-stone-500">
                          {activeBook.style.paper.foldSheetMm?.width ?? 297}×{activeBook.style.paper.foldSheetMm?.height ?? 210}mm · 3mm外出血
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFoldModalOpen(true)}
                        className="shrink-0 px-2.5 py-1 rounded bg-stone-900 text-white hover:bg-stone-800 font-medium"
                      >
                        折页设置 →
                      </button>
                    </div>
                  )}

                  {/* 自定义开本尺寸 */}
                  {activeBook.style.paper.size === 'custom' && (
                    <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-stone-50 border border-stone-200">
                      <label className="flex items-center gap-1 bg-white px-2 py-1 rounded border border-stone-200">
                        <span className="text-stone-400">宽mm</span>
                        <input
                          type="number"
                          min={80}
                          max={320}
                          value={activeBook.style.paper.customMm?.width ?? 140}
                          onChange={(e) =>
                            store.updateStyle((s) => {
                              s.paper.customMm = {
                                width: Math.max(80, Number(e.target.value) || 140),
                                height: s.paper.customMm?.height ?? 210,
                              };
                            })
                          }
                          className="w-full min-w-0 font-mono text-right outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1 bg-white px-2 py-1 rounded border border-stone-200">
                        <span className="text-stone-400">高mm</span>
                        <input
                          type="number"
                          min={100}
                          max={420}
                          value={activeBook.style.paper.customMm?.height ?? 210}
                          onChange={(e) =>
                            store.updateStyle((s) => {
                              s.paper.customMm = {
                                width: s.paper.customMm?.width ?? 140,
                                height: Math.max(100, Number(e.target.value) || 210),
                              };
                            })
                          }
                          className="w-full min-w-0 font-mono text-right outline-none"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {!grid.isFold && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-stone-500 shrink-0">装订方式</span>
                    <select
                      value={activeBook.style.paper.binding}
                      onChange={(e) => handleChangeBinding(e.target.value as BindingType)}
                      className="min-w-0 flex-1 px-2 py-1 rounded border border-stone-200 bg-stone-50"
                    >
                      {(Object.keys(BINDING_META) as BindingType[]).map((bKey) => (
                        <option key={bKey} value={bKey}>
                          {BINDING_META[bKey].optionText}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <p className="text-xs text-stone-500">{grid.isFold ? '按折面计数' : printedPages ? '按当前 PDF 计页' : '画布估算页数 · 精确预览后更新'}</p>
                <PrintSpecCard
                  paper={activeBook.style.paper}
                  spec={printSpec}
                  onChangePaperType={(paperType) =>
                    store.updateStyle((s) => {
                      s.paper.paperType = paperType;
                    })
                  }
                  onChangePaperWeight={(paperWeightGsm) =>
                    store.updateStyle((s) => {
                      s.paper.paperWeightGsm = paperWeightGsm;
                    })
                  }
                  onChangeTrailingBlanks={(count) =>
                    store.updateStyle((s) => {
                      s.paper.trailingBlankPages = count;
                    })
                  }
                  onOpenCoverPreview={() => setCoverOpen(true)}
                />

                {!grid.isFold && (
                  <div className="flex items-center justify-between">
                    <span className="text-stone-500">页面栏数</span>
                    <div className="flex items-center gap-1">
                      {([
                        [1, '单栏'],
                        [2, '双栏'],
                      ] as const).map(([cols, lbl]) => (
                        <button
                          key={cols}
                          onClick={() =>
                            store.updateStyle((s) => {
                              s.paper.columns = cols;
                            })
                          }
                          className={`px-2.5 py-1 rounded border transition ${
                            (activeBook.style.paper.columns ?? 1) === cols
                              ? 'bg-stone-900 text-white border-stone-900 font-medium'
                              : 'border-stone-200 bg-stone-50 text-stone-600'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-500 shrink-0">主题点缀色</span>
                  <div className="flex items-center gap-1.5">
                    {['#1f1f1f', '#990000', '#2c4c64', '#4d5e48', '#6b4e71', '#8b5a2b'].map((c) => (
                      <button
                        key={c}
                        title={c}
                        onClick={() => {
                          store.updateStyle((s) => {
                            s.typography.accentColor = c;
                            s.roles.sectionNum.color = c;
                            s.roles.chapterNum.color = c;
                          });
                        }}
                        className={`w-4 h-4 rounded-full ring-offset-2 ${
                          activeBook.style.typography.accentColor.toLowerCase() === c ? 'ring-2 ring-stone-900' : ''
                        }`}
                        style={{ background: c }}
                      />
                    ))}
                    <label
                      title="自定义任意主题色"
                      className="w-5 h-5 rounded-full border border-stone-300 flex items-center justify-center cursor-pointer overflow-hidden bg-white hover:border-stone-500"
                    >
                      <input
                        type="color"
                        aria-label="自定义主题点缀色"
                        value={activeBook.style.typography.accentColor}
                        onChange={(e) => {
                          const c = e.target.value;
                          store.updateStyle((s) => {
                            s.typography.accentColor = c;
                            s.roles.sectionNum.color = c;
                            s.roles.chapterNum.color = c;
                          });
                        }}
                        className="w-6 h-6 p-0 border-0 cursor-pointer bg-transparent"
                      />
                    </label>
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
                    {activeBook.style.templateId === 'ao3-classic' && (
                      <div className="mb-3 space-y-2">
                        <label className="flex items-center gap-2">
                          <input type="checkbox" disabled={grid.isFold}
                            checked={!grid.isFold && !!activeBook.style.typography.separateMetadataPage}
                            onChange={e => store.updateStyle(s => { s.typography.separateMetadataPage = e.target.checked; })} />
                          AO3 元数据独立扉页
                        </label>
                        <button className="rounded border px-2 py-1" onClick={() => store.updateStyle(s => {
                          const novel = s.typography.firstLineIndentEm === 0;
                          s.typography.firstLineIndentEm = novel ? 2 : 0;
                          s.typography.paragraphGapPt = novel ? 0 : 9;
                        })}>{activeBook.style.typography.firstLineIndentEm === 0 ? '切换为小说缩进' : '恢复 AO3 段距'}</button>
                      </div>
                    )}
                    <div className="flex justify-between mb-1"><span className="text-stone-500">段首缩进</span><span className="font-mono">{activeBook.style.typography.firstLineIndentEm} 字符</span></div>
                    <input type="range" min={0} max={3} step={0.5} value={activeBook.style.typography.firstLineIndentEm} onChange={(e) => store.updateStyle((s) => { s.typography.firstLineIndentEm = Number(e.target.value); })} className="w-full studio-range" />
                  </div>
                </div>
              </div>
            )}

            {inspTab === 'chrome' && (
              <div className="space-y-3.5">
                <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-2.5">
                  <div className="font-medium">全书场景转场标识与留白</div>
                  {activeBook.chapterOrder.flatMap((id) => {
                    const blocks = blocksMap[id] ?? [];
                    return blocks.map((block, i) => {
                      if (block.type !== 'scene-break') return null;
                      const loc = blockLocations[block.id]?.[0];
                      if (loc?.spreadIndex !== spread) return null;
                      return (
                        <div key={block.id} className="flex items-center gap-2">
                          <span className="truncate flex-1">第 {loc.pageNumber} 页 · {blocks[i - 1]?.raw.slice(-12) || '章首'} 后</span>
                          <button className="shrink-0 underline" onClick={() => {
                            store.setChapterBlocks(id, blocks.filter(b => b.id !== block.id));
                            notify('已移除此处转场，可撤销');
                          }}>移除此处转场</button>
                        </div>
                      );
                    });
                  })}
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
                      <input
                        type="text"
                        value={activeBook.style.headerFooter.headerEven}
                        placeholder="留空则左页不显示"
                        onChange={(e) => store.updateStyle((s) => { s.headerFooter.headerEven = e.target.value; })}
                        className="w-full px-2 py-1 rounded border border-stone-200 bg-white"
                      />
                    </div>
                    <div>
                      <span className="text-[11px] text-stone-500 block mb-0.5">右页（奇页）</span>
                      <select
                        aria-label="右页页眉模式"
                        value={activeBook.style.headerFooter.headerOddMode}
                        onChange={(e) =>
                          store.updateStyle((s) => {
                            s.headerFooter.headerOddMode = e.target.value as 'chapter-title' | 'custom' | 'none';
                          })
                        }
                        className="w-full px-2 py-1 rounded border border-stone-200 bg-white"
                      >
                        <option value="chapter-title">自动显示章名</option>
                        <option value="custom">自定义文字</option>
                        <option value="none">留空不显示</option>
                      </select>
                    </div>
                  </div>
                  {activeBook.style.headerFooter.headerOddMode === 'custom' && (
                    <input
                      type="text"
                      value={activeBook.style.headerFooter.headerOddCustom}
                      placeholder="输入右页页眉文字（留空不显示）"
                      onChange={(e) =>
                        store.updateStyle((s) => {
                          s.headerFooter.headerOddCustom = e.target.value;
                        })
                      }
                      className="w-full px-2 py-1 rounded border border-stone-200 bg-white"
                    />
                  )}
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
                  {activeRole === 'quote' && (
                    <div className="text-[10px] text-stone-400 mb-1.5">
                      同步控制书信、引文及 AO3 标签档案框 / Summary / Notes 的字体、字号与颜色
                    </div>
                  )}
                  <input
                    type="range"
                    min={6.5}
                    max={24}
                    step={0.25}
                    aria-label={`${ROLE_LABELS[activeRole]}字号`}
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
                  <select aria-label={`${ROLE_LABELS[activeRole]}对齐`} value={activeRoleToken.align} onChange={(e) => store.updateRole(activeRole, { align: e.target.value as AlignMode })} className="px-1.5 py-1.5 rounded border border-stone-200 bg-stone-50">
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
                  <input type="file" accept=".ttf,.otf" className="hidden" onChange={(e) => void handleUploadLocalFont(e.target.files?.[0])} />
                </label>
              </div>
            )}

            {inspTab === 'decor' && (
              <div className="space-y-3.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="block p-2.5 rounded-lg border border-dashed border-stone-300 bg-stone-50 text-center cursor-pointer hover:bg-stone-100 transition">
                    <div className="font-medium text-stone-800">+ 装饰图 / 水印</div>
                    <div className="text-[10px] text-stone-500 mt-0.5">支持多选 · 自由拖放</div>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleUploadDecorImages(e.target.files, false);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>
                  <label className="block p-2.5 rounded-lg border border-dashed border-stone-300 bg-stone-50 text-center cursor-pointer hover:bg-stone-100 transition">
                    <div className="font-medium text-stone-800">+ 满幅背景铺底</div>
                    <div className="text-[10px] text-stone-500 mt-0.5">置于底层 · 同调装饰</div>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        void handleUploadDecorImages(e.target.files, true);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>
                </div>

                {/* 多图层管理列表 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-stone-500">
                    <span>已添加装饰图层 ({activeBook.decorLayers.length})</span>
                    <button
                      onClick={() => {
                        const id = `decor-vec-${Date.now()}`;
                        store.addDecorLayer({
                          id,
                          name: `星标水印 ${activeBook.decorLayers.length + 1}`,
                          assetId: activeBook.style.templateId === 'route-modern' ? 'builtin:route-badge' : 'builtin:botanical',
                          visible: true,
                          locked: false,
                          zLayer: 'underlay',
                          zIndex: activeBook.decorLayers.length + 1,
                          xPct: 68,
                          yPct: 16,
                          sizeMm: 26,
                          rotationDeg: 0,
                          opacity: 0.22,
                          scope: { masterClasses: ['chapter-opener'] },
                        });
                        setActiveDecorId(id);
                        store.setMode('decor');
                      }}
                      className="text-stone-700 hover:text-stone-900 underline"
                    >
                      + 内置矢量
                    </button>
                  </div>

                  <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                    {activeBook.decorLayers.map((layer) => {
                      const isSel = activeDecor?.id === layer.id;
                      const thumbUrl = decorUploadUrls[layer.assetId];
                      return (
                        <div
                          key={layer.id}
                          onClick={() => setActiveDecorId(layer.id)}
                          className={`px-2 py-1.5 rounded-md border flex items-center justify-between gap-1.5 cursor-pointer transition ${
                            isSel ? 'border-stone-900 bg-stone-50 font-medium' : 'border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {thumbUrl ? (
                              <img src={thumbUrl} alt="" className="w-5 h-5 rounded object-cover border border-stone-200 shrink-0" />
                            ) : (
                              <Layers className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                            )}
                            <span className="truncate text-[11px]">{layer.name}</span>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => store.updateDecorLayer(layer.id, { visible: !layer.visible })}
                              title={layer.visible ? '隐藏图层' : '显示图层'}
                              className="p-1 rounded hover:bg-stone-200/70 text-stone-500"
                            >
                              {layer.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-50" />}
                            </button>
                            <button
                              onClick={() => {
                                const dupId = store.duplicateDecorLayer(layer.id);
                                if (dupId) setActiveDecorId(dupId);
                              }}
                              title="复制图层"
                              className="p-1 rounded hover:bg-stone-200/70 text-stone-500"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => {
                                store.deleteDecorLayer(layer.id);
                                if (activeDecor?.id === layer.id) setActiveDecorId(null);
                                notify(`已删除装饰「${layer.name}」`);
                              }}
                              title="删除图层"
                              className="p-1 rounded hover:bg-red-50 text-stone-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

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
                      <div className="flex justify-between mb-1"><span className="text-stone-500">尺寸大小（也可在画布直接拖角点）</span><span className="font-mono">{activeDecor.sizeMm} mm</span></div>
                      <input type="range" min={8} max={420} value={activeDecor.sizeMm} onChange={(e) => store.updateDecorLayer(activeDecor.id, { sizeMm: Number(e.target.value) })} className="w-full studio-range" />
                    </div>

                    <div>
                      <div className="flex justify-between mb-1"><span className="text-stone-500">旋转角度</span><span className="font-mono">{activeDecor.rotationDeg}°</span></div>
                      <input type="range" min={-180} max={180} value={activeDecor.rotationDeg} onChange={(e) => store.updateDecorLayer(activeDecor.id, { rotationDeg: Number(e.target.value) })} className="w-full studio-range" />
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
            {inspTab === 'roles' && (
              <p className="text-center text-xs text-stone-600">文字角色设置即时应用到全书。</p>
            )}
            {toast && <div className="text-center text-xs text-stone-600 py-0.5">{toast}</div>}
          </div>
        </aside>
      </div>

      <BookshelfDrawer
        open={shelfOpen}
        onClose={() => setShelfOpen(false)}
        onBackup={handleBackup}
        onRestore={handleRestore}
      />
      {pdfProof && <PdfProofDialog {...pdfProof} onPageCount={recordPageCount} draftPages={grid.isFold ? undefined : totalPages} close={() => setPdfProof(null)} />}
      <ConfirmDialog
        open={!!pendingDeleteChapter}
        title={`删除章节「${pendingDeleteChapter?.title ?? ''}」？`}
        message="章节正文会从这本书里移除。删除后可以用 Ctrl/Cmd+Z 或顶栏的撤销按钮找回。"
        confirmLabel="删除章节"
        danger
        onCancel={() => setPendingDeleteChapter(null)}
        onConfirm={() => {
          const target = pendingDeleteChapter;
          setPendingDeleteChapter(null);
          if (!target) return;
          void store.deleteChapter(target.id).then((deleted) => {
            if (deleted) notify(`已删除章节「${target.title}」，可用 Ctrl/Cmd+Z 撤销`);
          });
        }}
      />
      <TemplateVaultModal open={vaultOpen} onClose={() => setVaultOpen(false)} onNotify={notify} />
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onConfirmImport={async (chapters, replace) => {
          await store.importChapters(chapters, replace);
          setSpread(pageViews(activeBook.style.toc, grid.foldPanels, singlePage).frontViews);
          notify(`成功导入 ${chapters.length} 篇章节并已自动重排`);
        }}
      />
      <OnboardingModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onOpenImport={() => setImportOpen(true)}
      />
      <CoverPreviewModal
        open={coverOpen}
        book={activeBook}
        spec={printSpec}
        onUpdateCover={(patch) => store.updateBookCover(patch)}
        onClose={() => setCoverOpen(false)}
        onNotify={notify}
      />
      <IllustrationModal
        open={illustrationTarget !== null}
        chapterTitle={
          illustrationTarget ? (activeBook.chapters[illustrationTarget.chapterId]?.title ?? '当前章节') : ''
        }
        editingBlock={
          illustrationTarget?.blockId
            ? (blocksMap[illustrationTarget.chapterId]?.find((b) => b.id === illustrationTarget.blockId) ?? null)
            : null
        }
        insertAnchorLabel={
          illustrationTarget?.afterBlockId
            ? (() => {
                const blk = blocksMap[illustrationTarget.chapterId]?.find(
                  (b) => b.id === illustrationTarget.afterBlockId,
                );
                const snippet = blk?.raw.trim().slice(0, 14) ?? '';
                return snippet ? `紧接「${snippet}…」之后` : '当前所选段落之后';
              })()
            : undefined
        }
        previewUrl={
          illustrationTarget?.blockId
            ? (() => {
                const blk = blocksMap[illustrationTarget.chapterId]?.find((b) => b.id === illustrationTarget.blockId);
                return blk?.assetId ? decorUploadUrls[blk.assetId] : undefined;
              })()
            : undefined
        }
        onClose={() => setIllustrationTarget(null)}
        onSubmit={handleSubmitIllustration}
      />
      {foldModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/40 backdrop-blur-[1px]" onClick={() => setFoldModalOpen(false)} />
          <div className="relative z-10 w-full max-w-2xl max-h-[90dvh] overflow-y-auto bg-white rounded-xl border border-stone-200 shadow-2xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-stone-200">
              <div>
                <h2 className="text-sm font-semibold text-stone-900">同人无料折页配置</h2>
                <p className="text-[11px] text-stone-500 mt-0.5">支持任意展开纸张自动重算折面宽、正面封面预留与整张含 3mm 出血铺底图</p>
              </div>
              <button
                type="button"
                onClick={() => setFoldModalOpen(false)}
                className="px-3 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
              >
                完成
              </button>
            </div>
            <FoldSettingsPanel
              style={activeBook.style}
              onUpdatePaper={(updater) =>
                store.updateStyle((s) => {
                  updater(s.paper);
                })
              }
              onOpenDecorPanel={() => {
                setFoldModalOpen(false);
                store.setMode('decor');
                setInspTab('decor');
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
