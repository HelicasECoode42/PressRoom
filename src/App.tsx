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
  Layers,
  LayoutGrid,
  Plus,
  Sparkles,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import { usePressStore } from './app/usePressStore';
import { BINDING_MIN_INSIDE_MM, calculateGridMetrics, estimateSpineMm } from './core/grid/gridCalculator';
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
import { inspectBlocksGB15834, type CleanIssue } from './core/text/textCleaner';
import { generateTypstSource } from './core/typst/generator';
import { compileTypstToPdf, rasterizeImageWithOpacity, registerLocalFontBuffer } from './engine/typstCompiler';
import { db } from './infra/db';
import { exportTypstProjectZip, triggerBlobDownload } from './infra/exporters';
import { BookSpreadCanvas, type BlockLocation, type PaginatedChapterStart } from './ui/BookSpreadCanvas';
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
  const [blockLocations, setBlockLocations] = useState<Record<string, BlockLocation>>({});
  const [pageTurnSignal, setPageTurnSignal] = useState<{ dir: number; trigger: 'pointer' | 'keyboard'; seq: number }>({
    dir: 0,
    trigger: 'pointer',
    seq: 0,
  });
  const [highlightBlockSignal, setHighlightBlockSignal] = useState<{ blockId: string; seq: number } | null>(null);

  const [inspTab, setInspTab] = useState<'layout' | 'chrome' | 'roles' | 'decor'>('layout');
  const [activeRole, setActiveRole] = useState<TextRoleId>('body');
  const [activeDecorId, setActiveDecorId] = useState<string | null>(null);
  const [dragChapterIdx, setDragChapterIdx] = useState<number | null>(null);
  const [dropChapterIdx, setDropChapterIdx] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [compilingPdf, setCompilingPdf] = useState(false);
  const [compilingMsg, setCompilingMsg] = useState('');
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
    // 从 IndexedDB 恢复已导入的装饰图片素材
    void db.assets
      .where('kind')
      .equals('image')
      .toArray()
      .then((rows) => {
        if (rows.length === 0) return;
        const map: Record<string, string> = {};
        for (const row of rows) {
          map[row.id] = URL.createObjectURL(row.blob);
        }
        setDecorUploadUrls((prev) => ({ ...map, ...prev }));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    document.body.dataset.mode = mode;
  }, [mode]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? books[0],
    [books, activeBookId],
  );
  const activeChapter = activeBook.chapters[activeChapterId] ?? activeBook.chapters[activeBook.chapterOrder[0]];

  // 分章计算国标检查问题，附带章节名、物理页码与对页索引，支持点击一键回跳定位
  const locatedIssues = useMemo(() => {
    const out: Array<
      CleanIssue & {
        chapterId: string;
        chapterTitle: string;
        pageNumber?: number;
        spreadIndex?: number;
        excerpt: string;
      }
    > = [];
    for (const chId of activeBook.chapterOrder) {
      const ch = activeBook.chapters[chId];
      const blocks = blocksMap[chId] ?? [];
      const found = inspectBlocksGB15834(blocks);
      for (const iss of found) {
        const loc = blockLocations[iss.blockId];
        out.push({
          ...iss,
          chapterId: chId,
          chapterTitle: ch?.title ?? '未命名章节',
          pageNumber: loc?.pageNumber,
          spreadIndex: loc?.spreadIndex,
          excerpt: iss.before.length > 36 ? `${iss.before.slice(0, 36)}…` : iss.before,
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
    (info: {
      totalPhysicalPages: number;
      totalSpreads: number;
      chapterStarts: PaginatedChapterStart[];
      blockLocations: Record<string, BlockLocation>;
    }) => {
      setTotalPages(info.totalPhysicalPages);
      setTotalSpreads(info.totalSpreads);
      setChapterStarts(info.chapterStarts);
      setBlockLocations(info.blockLocations);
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

  // 支持一次批量导入多张装饰图片（持久存入 IndexedDB，不覆盖已有图层）
  const handleUploadDecorImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastCreatedId: string | null = null;
    const baseCount = activeBook.decorLayers.length;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const now = Date.now() + i;
      const assetId = `img-${now}-${Math.random().toString(36).slice(2, 5)}`;
      const layerId = `decor-${now}-${Math.random().toString(36).slice(2, 5)}`;
      const objectUrl = URL.createObjectURL(file);

      await db.assets.put({
        id: assetId,
        name: file.name,
        mimeType: file.type || 'image/png',
        kind: 'image',
        blob: file,
        createdAt: now,
      });

      setDecorUploadUrls((prev) => ({ ...prev, [assetId]: objectUrl }));
      store.addDecorLayer({
        id: layerId,
        name: file.name.replace(/\.[^.]+$/, ''),
        assetId,
        visible: true,
        locked: false,
        zLayer: 'overlay',
        zIndex: baseCount + i + 1,
        xPct: Math.min(72, 18 + ((baseCount + i) % 5) * 12),
        yPct: Math.min(74, 14 + ((baseCount + i) % 4) * 14),
        sizeMm: 30,
        rotationDeg: 0,
        opacity: 0.78,
        scope: { masterClasses: ['chapter-opener', 'body-odd'] },
      });
      lastCreatedId = layerId;
    }

    if (lastCreatedId) setActiveDecorId(lastCreatedId);
    store.setMode('decor');
    setInspTab('decor');
    notify(`已新增 ${files.length} 张装饰图，可直接在书页拖拽移动或拉右下角缩放`);
  };

  // 点击检查条目：跳转至对应页、切到改文字模式并闪烁定位该段
  const handleJumpToIssue = (iss: (typeof locatedIssues)[number]) => {
    store.setActiveChapter(iss.chapterId);
    store.setMode('text');
    if (typeof iss.spreadIndex === 'number') {
      goSpread(iss.spreadIndex, 'pointer');
    }
    setHighlightBlockSignal((prev) => ({ blockId: iss.blockId, seq: (prev?.seq ?? 0) + 1 }));
    notify(`已定位至「${iss.chapterTitle}」${iss.pageNumber ? `第 ${iss.pageNumber} 页` : ''}`);
  };

  // 单条检查问题一键修复
  const handleQuickFixIssue = (iss: (typeof locatedIssues)[number]) => {
    if (iss.after === iss.before) return;
    const chBlocks = [...(blocksMap[iss.chapterId] ?? [])];
    const idx = chBlocks.findIndex((b) => b.id === iss.blockId);
    if (idx < 0) return;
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

  const buildDecorExportAssets = async () => {
    const shadowFiles: Record<string, Uint8Array> = {};
    const decorFileMap: Record<string, string> = {};
    const zipBlobs: Record<string, { ext: string; bytes: Uint8Array }> = {};

    for (const layer of activeBook.decorLayers) {
      if (!layer.visible) continue;
      const url = decorUploadUrls[layer.assetId];
      if (!url) continue;
      const pngBytes = await rasterizeImageWithOpacity(url, layer.opacity);
      if (pngBytes) {
        const relPath = `decor/${layer.id}.png`;
        shadowFiles[`/${relPath}`] = pngBytes;
        decorFileMap[layer.id] = relPath;
        zipBlobs[layer.id] = { ext: 'png', bytes: pngBytes };
      }
    }
    return { shadowFiles, decorFileMap, zipBlobs };
  };

  const handleExportTypZip = async () => {
    const { zipBlobs } = await buildDecorExportAssets();
    await exportTypstProjectZip(activeBook, blocksMap, true, zipBlobs);
    notify('已导出含装饰图的 .typ 源码工程包');
  };

  const handleExportPdf = async () => {
    setCompilingPdf(true);
    setCompilingMsg('准备装饰资源…');
    try {
      const { shadowFiles, decorFileMap } = await buildDecorExportAssets();
      const customFontNames: Record<string, string> = {};
      for (const f of customFonts) customFontNames[f.id] = f.typstFamily;
      const typSource = generateTypstSource(activeBook, blocksMap, {
        includeBleed: true,
        customFontNames,
        decorFileMap,
      });
      const pdfBytes = await compileTypstToPdf(typSource, {
        shadowFiles,
        onProgress: (m) => setCompilingMsg(m),
      });
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      triggerBlobDownload(new Blob([copy], { type: 'application/pdf' }), `${activeBook.meta.title || 'book'}-print.pdf`);
      notify('已导出含中文字体与装饰图层的送印 PDF');
    } catch (err) {
      notify(`PDF 编译失败（可先点 .typ 导出源码包）：${err instanceof Error ? err.message : ''}`);
    } finally {
      setCompilingPdf(false);
      setCompilingMsg('');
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

  const hasRedAudit =
    grid.insideUnsafe ||
    activeBook.decorLayers.some(
      (l) => l.visible && (l.xPct < 5 || l.xPct > 84 || l.yPct < 5 || l.yPct > 86),
    ) ||
    locatedIssues.some((i) => i.severity === 'error');
  const hasYellowAudit = locatedIssues.length > 0 || grid.outsideUnsafe || grid.lineDenseWarning;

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
            onClick={() => void handleExportTypZip()}
            className="px-2 py-1 rounded-md border border-stone-200 hover:bg-stone-100 flex items-center gap-1"
          >
            <FileArchive className="w-3.5 h-3.5" />
            <span>.typ</span>
          </button>

          <button
            onClick={() => void handleExportPdf()}
            disabled={compilingPdf}
            title={compilingMsg || '在浏览器本地编译送印 PDF'}
            className="px-3 py-1 rounded-md bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-50 font-medium flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{compilingPdf ? (compilingMsg || '编译中…') : '导出 PDF'}</span>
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
              <div className="space-y-1.5 text-xs overflow-y-auto flex-1">
                <div className="text-[11px] text-stone-400 px-1">按住左侧手柄可拖动章节顺序，支持随时删除或新建</div>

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

                {activeBook.chapterOrder.map((chId, chIdx) => {
                  const ch = activeBook.chapters[chId];
                  if (!ch) return null;
                  const startInfo = chapterStarts.find((s) => s.chapterId === chId);
                  const pageNum = startInfo?.pageNumber ?? 3;
                  const frontOffset = activeBook.style.toc.enabled ? (activeBook.style.toc.versoBlank ? 3 : 2) : 1;
                  const targetSpread =
                    (activeBook.style.toc.enabled ? 1 : 0) + Math.max(0, Math.floor((pageNum - frontOffset) / 2));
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
                            <div className="text-[10px] text-stone-400">文 / {ch.author}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {linked.map((mc) => (
                            <span
                              key={mc}
                              title={`已启用装饰：${PAGE_MASTER_META[mc].label}`}
                              className={`w-2 h-2 rounded-full ${PAGE_MASTER_META[mc].dotClass}`}
                            />
                          ))}
                          <span className="font-mono text-[11px] text-stone-400">p.{pageNum}</span>
                        </div>
                      </button>
                      {activeBook.chapterOrder.length > 1 && (
                        <button
                          onClick={() => {
                            void store.deleteChapter(chId).then(() => notify(`已删除章节「${ch.title}」`));
                          }}
                          title="删除此章节"
                          className="p-1 rounded text-stone-300 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}

                <button
                  onClick={() => {
                    void store.addChapter().then((newId) => {
                      if (newId) notify('已新建章节，切至「改文字」即可撰写');
                    });
                  }}
                  className="w-full mt-2 py-1.5 rounded-md border border-dashed border-stone-300 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center gap-1 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>新建章节</span>
                </button>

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
              <div className="space-y-2 text-xs overflow-y-auto flex-1">
                {grid.insideUnsafe && (
                  <button
                    onClick={() => {
                      setInspTab('layout');
                      if (!showGuides) store.toggleGuides();
                    }}
                    className="w-full text-left p-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100/70 text-red-800 transition"
                  >
                    <div className="font-medium">🔴 订口偏窄易吃字</div>
                    <div className="mt-0.5 text-red-700/80">
                      当前订口 {activeBook.style.margins.insideMm}mm，所选装订建议 ≥ {grid.minInsideMm}mm（点此查看安全线）。
                    </div>
                  </button>
                )}
                {hasRedAudit && !grid.insideUnsafe && !locatedIssues.some((i) => i.severity === 'error') && (
                  <button
                    onClick={() => {
                      store.setMode('decor');
                      setInspTab('decor');
                    }}
                    className="w-full text-left p-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100/70 text-red-800 transition"
                  >
                    <div className="font-medium">🔴 装饰图贴近裁切边</div>
                    <div className="mt-0.5 text-red-700/80">装饰物闯入成品安全区，点击切至调装饰模式微调。</div>
                  </button>
                )}
                {locatedIssues.length > 0 && (
                  <div className="text-[11px] text-stone-400 px-0.5">
                    共检出 {locatedIssues.length} 处国标/空白提示，点击条目可直达对应页并高亮段落：
                  </div>
                )}
                {locatedIssues.map((iss) => (
                  <div
                    key={`${iss.chapterId}-${iss.id}`}
                    className={`p-2.5 rounded-lg border transition ${
                      iss.severity === 'error'
                        ? 'border-red-200 bg-red-50/80 text-red-900'
                        : 'border-amber-200 bg-amber-50/80 text-amber-900'
                    }`}
                  >
                    <button
                      onClick={() => handleJumpToIssue(iss)}
                      className="w-full text-left group"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-medium">
                          {iss.severity === 'error' ? '🔴' : '🟡'} {iss.ruleCode}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/80 text-stone-600 group-hover:bg-stone-900 group-hover:text-white transition">
                          {iss.pageNumber ? `定位 p.${iss.pageNumber}` : '点击定位'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-85">{iss.message}</div>
                      <div className="mt-1.5 px-2 py-1 rounded bg-white/75 text-[11px] text-stone-700 truncate font-serif-sc">
                        「{iss.chapterTitle}」{iss.excerpt}
                      </div>
                    </button>
                    {iss.after !== iss.before && (
                      <div className="mt-1.5 flex justify-end">
                        <button
                          onClick={() => handleQuickFixIssue(iss)}
                          className="px-2 py-0.5 rounded bg-white border border-amber-300/80 hover:bg-stone-900 hover:text-white hover:border-stone-900 text-[11px] flex items-center gap-1 transition"
                        >
                          <Wand2 className="w-3 h-3" />
                          <span>一键修复</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {!hasRedAudit && locatedIssues.length === 0 && (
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
                    onChange={(e) => handleChangeBinding(e.target.value as BindingType)}
                    className="px-2 py-1 rounded border border-stone-200 bg-stone-50"
                  >
                    <option value="perfect">胶装 (订口≥23mm · 铣背吃口)</option>
                    <option value="smyth-sewn">锁线 (订口≥22mm · 平摊)</option>
                    <option value="saddle-stitch">骑马钉 (订口≥19mm · 无内侧出血)</option>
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
                  <div className="font-medium text-stone-800">+ 批量导入多张 PNG / JPG / SVG 装饰图</div>
                  <div className="text-[11px] text-stone-500 mt-0.5">支持一次多选；画布内直接拖动位置、拉右下角缩放尺寸</div>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadDecorImages(e.target.files);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>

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
                      <input type="range" min={8} max={120} value={activeDecor.sizeMm} onChange={(e) => store.updateDecorLayer(activeDecor.id, { sizeMm: Number(e.target.value) })} className="w-full studio-range" />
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
