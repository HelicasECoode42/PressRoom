import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { illustrationBox } from '../core/grid/illustration';
import { calculateGridMetrics } from '../core/grid/gridCalculator';
import { computeFoldSideLayout } from '../core/grid/foldLayout';
import { getVisibleColophonRows } from '../core/print/colophon';
import { pageViews } from '../core/grid/pageViews';
import { matchesPageScope } from '../core/style/presets';
import type {
  BookProject,
  CanvasEditMode,
  ContentBlock,
  DecorationLayer,
  FontDescriptor,
  PageMasterClass,
} from '../core/schema/types';
import { EASE_OUT, getMotionDuration, prefersReducedMotion } from './motion';
import { escapeHtml, getFontCssClass } from './book/previewText';
import { safeColor } from '../core/schema/sanitize';
import { useBookPagination, type PaginatedPage, type PaginationInfo } from './book/useBookPagination';
import {
  ParagraphEditor,
  placeCaretAtOffset,
  wrapWithMarkdown,
  type EditPosition,
  type FormatSelection,
} from './book/ParagraphEditor';
import { footnoteMark, renderInlineSliceToHtml } from '../core/text/inlineMarkdown';
import { InlineMarkdownSlice, type InlineRenderStyle } from './book/inlineDom';
import { PageGuides } from './book/PageGuides';
import { usePageTurn, type PageTurnSignal } from './book/usePageTurn';

interface Props {
  book: BookProject;
  blocksMap: Record<string, ContentBlock[]>;
  allFonts: FontDescriptor[];
  mode: CanvasEditMode;
  showGuides: boolean;
  singlePage: boolean;
  spread: number;
  pageTurnSignal: PageTurnSignal;
  highlightBlockSignal: { blockId: string; sliceStart: number; seq: number } | null;
  activeDecorId: string | null;
  decorUploadUrls: Record<string, string>;
  onSpreadChange: (nextSpread: number, trigger?: 'pointer' | 'keyboard') => void;
  onPaginationComputed: (info: PaginationInfo) => void;
  onUpdateChapterBlocks: (chapterId: string, blocks: ContentBlock[]) => void;
  onUpdateSpacing: (kind: 'para' | 'break', valuePt: number) => void;
  onSelectDecor: (layerId: string) => void;
  onUpdateDecorPos: (layerId: string, xPct: number, yPct: number) => void;
  onUpdateDecorSize: (layerId: string, sizeMm: number) => void;
  onEditIllustration?: (chapterId: string, blockId: string) => void;
  onInsertIllustrationAfter?: (chapterId: string, afterBlockId: string) => void;
  onToast: (msg: string) => void;
}

const CN_NUMS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

function isDecorUnsafe(layer: DecorationLayer): boolean {
  // 满幅铺底背景图（≥120mm 且置于底层）天然铺到出血边，不报裁切告警
  if (layer.zLayer === 'underlay' && layer.sizeMm >= 120) return false;
  return layer.visible && (layer.xPct < 5 || layer.xPct > 84 || layer.yPct < 5 || layer.yPct > 86);
}

export function BookSpreadCanvas({
  book,
  blocksMap,
  allFonts,
  mode,
  showGuides,
  singlePage,
  spread,
  pageTurnSignal,
  highlightBlockSignal,
  activeDecorId,
  decorUploadUrls,
  onSpreadChange,
  onPaginationComputed,
  onUpdateChapterBlocks,
  onUpdateSpacing,
  onSelectDecor,
  onUpdateDecorPos,
  onUpdateDecorSize,
  onEditIllustration,
  onInsertIllustrationAfter,
  onToast,
}: Props) {
  const spreadViewRef = useRef<HTMLDivElement | null>(null);
  const bookContainerRef = useRef<HTMLDivElement | null>(null);
  const leftPageRef = useRef<HTMLDivElement | null>(null);
  const rightPageRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [measuredPageW, setMeasuredPageW] = useState(390);
  const [liveDragParaGap, setLiveDragParaGap] = useState<number | null>(null);
  const [liveDragBreakGap, setLiveDragBreakGap] = useState<number | null>(null);
  const [liveResizeBadge, setLiveResizeBadge] = useState<{ layerId: string; sizeMm: number } | null>(null);
  const [liveImgResize, setLiveImgResize] = useState<{ blockId: string; widthPercent: number } | null>(null);
  const [editingQuoteId, setEditingQuoteId] = useState<string | null>(null);

  const formatRef = useRef<FormatSelection | null>(null);
  const pendingPosition = useRef<EditPosition | null>(null);
  const transferringFocusRef = useRef(false);
  const [liveDraft, setLiveDraft] = useState<{ chapterId: string; blockId: string; raw: string } | null>(null);
  const [wholeSelected, setWholeSelected] = useState<{ chapterId: string; blockId: string } | null>(null);
  const [selectionPopover, setSelectionPopover] = useState<{ x: number; y: number } | null>(null);
  const prevSingleRef = useRef(singlePage);
  const prevRightRectRef = useRef<DOMRect | null>(null);

  useEffect(() => {
    if (mode !== 'text') {
      setLiveDraft(null);
      setWholeSelected(null);
      setSelectionPopover(null);
    }
  }, [mode, book.id]);

  // 划线或跨页 Ctrl+A 时，在选区正上方浮现轻量格式条（零占位，不推挤画布）
  useEffect(() => {
    if (mode !== 'text') return;
    const updatePopover = () => {
      const container = bookContainerRef.current;
      if (!container) { setSelectionPopover(null); return; }
      if (wholeSelected) {
        const el = container.querySelector<HTMLElement>(`p[data-bid="${CSS.escape(wholeSelected.blockId)}"]`);
        if (el) {
          const rect = el.getBoundingClientRect();
          setSelectionPopover({
            x: Math.max(120, Math.min(window.innerWidth - 120, rect.left + rect.width / 2)),
            y: Math.max(56, rect.top - 8),
          });
          return;
        }
      }
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) {
        setSelectionPopover(null);
        return;
      }
      const anchorEl = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest<HTMLElement>('p[data-bid]');
      const focusEl = (sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement)?.closest<HTMLElement>('p[data-bid]');
      if (!anchorEl || !focusEl || !container.contains(anchorEl) || !container.contains(focusEl) || anchorEl.dataset.bid !== focusEl.dataset.bid) {
        setSelectionPopover(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSelectionPopover(null);
        return;
      }
      setSelectionPopover({
        x: Math.max(120, Math.min(window.innerWidth - 120, rect.left + rect.width / 2)),
        y: Math.max(56, rect.top - 8),
      });
    };
    updatePopover();
    document.addEventListener('selectionchange', updatePopover);
    window.addEventListener('resize', updatePopover);
    return () => {
      document.removeEventListener('selectionchange', updatePopover);
      window.removeEventListener('resize', updatePopover);
    };
  }, [mode, wholeSelected, spread]);

  const effectiveBlocksMap = useMemo(() => {
    if (!liveDraft) return blocksMap;
    const list = blocksMap[liveDraft.chapterId];
    if (!list) return blocksMap;
    const idx = list.findIndex((b) => b.id === liveDraft.blockId);
    if (idx < 0 || list[idx].raw === liveDraft.raw) return blocksMap;
    const nextList = [...list];
    nextList[idx] = { ...list[idx], raw: liveDraft.raw };
    return { ...blocksMap, [liveDraft.chapterId]: nextList };
  }, [blocksMap, liveDraft]);

  const grid = calculateGridMetrics(book.style);
  const mm = measuredPageW / grid.sheetWidthMm;
  const insideBleedMm = grid.isFold || book.style.paper.binding === 'saddle-stitch' ? 0 : grid.bleedMm;
  const outsideBleedMm = grid.isFold ? 0 : grid.bleedMm;

  const effectiveParaGap = liveDragParaGap ?? book.style.typography.paragraphGapPt;
  const effectiveBreakGap = liveDragBreakGap ?? book.style.typography.sceneBreakGapPt;

  const buildInlineRenderStyle = useCallback(
    (px: number): InlineRenderStyle => {
      const r = book.style.roles;
      return {
        bodyPx: px,
        strongClass: getFontCssClass(r.bodyStrong.fontId, allFonts),
        strongScaleEm: r.bodyStrong.fontSizePt / r.body.fontSizePt,
        strongWeight: r.bodyStrong.fontWeight,
        strongColor: safeColor(r.bodyStrong.color, '#1c1b19'),
        accentColor: safeColor(book.style.typography.accentColor, '#9a3412'),
        showFootnote: book.style.headerFooter.showFootnote,
        footnoteStyle: book.style.headerFooter.footnoteStyle,
      };
    },
    [allFonts, book.style.headerFooter.footnoteStyle, book.style.headerFooter.showFootnote, book.style.roles, book.style.typography.accentColor],
  );

  const formatInlineCollapsed = useCallback(
    (fullRaw: string, bodyPx: number, sliceStart = 0, sliceEnd = fullRaw.length) =>
      renderInlineSliceToHtml(fullRaw, sliceStart, sliceEnd, {
        ...buildInlineRenderStyle(bodyPx),
        escapeHtml,
      }),
    [buildInlineRenderStyle],
  );

  // Use layout width so an in-flight transform never changes text pagination.
  useEffect(() => {
    const target = grid.isFold
      ? bookContainerRef.current?.querySelector<HTMLElement>('.page-sheet') ?? null
      : singlePage
        ? rightPageRef.current
        : leftPageRef.current;
    if (!target) return;
    const measure = () => {
      const w = target.clientWidth;
      if (w > 0) setMeasuredPageW(w);
    };
    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(target);
    return () => ro.disconnect();
  }, [singlePage, grid.isFold, grid.foldPanels, grid.sheetWidthMm, grid.sheetHeightMm]);

  const { pages, chapterStarts } = useBookPagination(
    book, effectiveBlocksMap, allFonts, decorUploadUrls, grid, mm, singlePage, measureRef, formatInlineCollapsed, onPaginationComputed,
  );

  // 审稿问题点击回跳：定位并高亮闪烁对应段落
  useEffect(() => {
    if (!highlightBlockSignal) return;
    const raf = requestAnimationFrame(() => {
      const { blockId, sliceStart } = highlightBlockSignal;
      const target = bookContainerRef.current?.querySelector<HTMLElement>(
        `.page-sheet .block-editable[data-bid="${CSS.escape(blockId)}"][data-slice-start="${sliceStart}"]`,
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.remove('audit-spotlight');
        void target.offsetWidth;
        target.classList.add('audit-spotlight');
        if (mode === 'text') {
          target.focus({ preventScroll: true });
        }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [highlightBlockSignal, mode, spread, pages]);

  // 单页放大 <-> 恢复对页 FLIP 连续变形
  useLayoutEffect(() => {
    const rightEl = rightPageRef.current;
    const leftEl = leftPageRef.current;
    if (!rightEl) return;
    const last = rightEl.getBoundingClientRect();
    let zoom: Animation | undefined;
    let reveal: Animation | undefined;
    if (prevSingleRef.current !== singlePage && prevRightRectRef.current) {
      const first = prevRightRectRef.current;
      const dur = getMotionDuration(450, 'pointer');
      if (!prefersReducedMotion() && first.width > 0 && last.width > 0) {
        const dx = first.left + first.width / 2 - (last.left + last.width / 2);
        const dy = first.top + first.height / 2 - (last.top + last.height / 2);
        const sx = first.width / last.width;
        const sy = first.height / last.height;
        zoom = rightEl.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`, zIndex: 20 },
            { transform: 'translate3d(0, 0, 0) scale(1, 1)', zIndex: 20 },
          ],
          { duration: dur, easing: EASE_OUT },
        );
        if (!singlePage && leftEl) {
          reveal = leftEl.animate(
            [
              { opacity: 0, transform: 'translate3d(-14px, 0, 0)', offset: 0 },
              { opacity: 0, transform: 'translate3d(-14px, 0, 0)', offset: 0.45 },
              { opacity: 1, transform: 'translate3d(0, 0, 0)', offset: 1 },
            ],
            { duration: dur, easing: EASE_OUT },
          );
        }
      }
    }
    prevSingleRef.current = singlePage;
    prevRightRectRef.current = last;
    return () => {
      zoom?.cancel();
      reveal?.cancel();
    };
  }, [singlePage, grid.isFold, grid.sheetWidthMm, grid.sheetHeightMm]);

  const focusEditPosition = useCallback((pos: EditPosition) => {
    const matchSlice = (item: PaginatedPage['columns'][number][number]) => {
      if (item.blockId !== pos.blockId) return false;
      if (pos.preferPreviousSlice) {
        return item.sliceStart < pos.offset && pos.offset <= item.sliceEnd;
      }
      return item.sliceStart <= pos.offset && pos.offset <= item.sliceEnd;
    };
    const page =
      pages.find((pg) => pg.chapterId === pos.chapterId && pg.columns.some((col) => col.some(matchSlice))) ??
      [...pages].reverse().find(
        (pg) => pg.chapterId === pos.chapterId && pg.columns.some((col) => col.some((item) => item.blockId === pos.blockId && item.sliceStart <= pos.offset)),
      );
    if (!page) return false;
    const index = pageViews(book.style.toc, grid.foldPanels, singlePage).viewForPage(page.pageNumber);
    if (index !== spread) {
      pendingPosition.current = pos;
      onSpreadChange(index);
      return false;
    }
    const candidates = Array.from(
      bookContainerRef.current?.querySelectorAll<HTMLElement>(`p[data-bid="${CSS.escape(pos.blockId)}"]`) ?? [],
    );
    const el =
      candidates.find((node) => {
        const s = Number(node.dataset.sliceStart);
        const e = Number(node.dataset.sliceEnd ?? s);
        return pos.preferPreviousSlice ? s < pos.offset && pos.offset <= e : s <= pos.offset && pos.offset <= e;
      }) ??
      [...candidates].reverse().find((node) => Number(node.dataset.sliceStart) <= pos.offset);
    if (!el) return false;
    pendingPosition.current = null;
    transferringFocusRef.current = true;
    try {
      if (document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
      const localOffset = Math.max(0, pos.offset - Number(el.dataset.sliceStart));
      placeCaretAtOffset(el, localOffset);
    } finally {
      transferringFocusRef.current = false;
    }
    return true;
  }, [pages, spread, onSpreadChange, book.style.toc, grid.foldPanels, singlePage]);

  // 实时重排、跨页导航、拆段或合并后，在新分页上按原文偏移精准恢复插入点。
  useLayoutEffect(() => {
    const pos = pendingPosition.current;
    if (!pos || mode !== 'text') return;
    focusEditPosition(pos);
  }, [pages, spread, mode, focusEditPosition]);

  const handleLiveDraft = useCallback(
    (draft: { chapterId: string; blockId: string; raw: string } | null, caret?: EditPosition) => {
      if (caret) pendingPosition.current = caret;
      setLiveDraft(draft);
    },
    [],
  );

  const handleNavigateSlice = useCallback(
    (pos: EditPosition) => {
      pendingPosition.current = pos;
      focusEditPosition(pos);
    },
    [focusEditPosition],
  );

  const applyFormat = useCallback((mark: string) => {
    const offsetInPara = (p: HTMLElement, targetNode: Node, targetOffset: number) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      range.setEnd(targetNode, targetOffset);
      return range.toString().length;
    };
    const commitRange = (chapterId: string, blockId: string, from: number, to: number) => {
      const list = effectiveBlocksMap[chapterId] ?? [];
      const idx = list.findIndex((b) => b.id === blockId);
      if (idx < 0) return false;
      const full = list[idx].raw;
      if (!full.length) return false;
      const { nextRaw, nextTo } = wrapWithMarkdown(full, from, to, mark);
      const storedList = [...(blocksMap[chapterId] ?? [])];
      const storedIdx = storedList.findIndex((b) => b.id === blockId);
      if (storedIdx < 0) return false;
      storedList[storedIdx] = { ...storedList[storedIdx], raw: nextRaw };
      setWholeSelected(null);
      setLiveDraft(null);
      pendingPosition.current = { chapterId, blockId, offset: nextTo };
      onUpdateChapterBlocks(chapterId, storedList);
      return true;
    };

    // 1. 整段选中（跨页 Ctrl+A）
    if (wholeSelected) {
      const blk = (effectiveBlocksMap[wholeSelected.chapterId] ?? []).find((b) => b.id === wholeSelected.blockId);
      if (blk && commitRange(wholeSelected.chapterId, wholeSelected.blockId, 0, blk.raw.length)) return;
    }

    // 2. 跨页拖选（例如从左页拖到右页）
    const sel = window.getSelection();
    if (sel?.rangeCount && !sel.isCollapsed && bookContainerRef.current) {
      const anchorEl = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest<HTMLElement>('p[data-bid]');
      const focusEl = (sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement)?.closest<HTMLElement>('p[data-bid]');
      if (
        anchorEl &&
        focusEl &&
        anchorEl !== focusEl &&
        bookContainerRef.current.contains(anchorEl) &&
        bookContainerRef.current.contains(focusEl) &&
        anchorEl.dataset.bid === focusEl.dataset.bid &&
        anchorEl.dataset.chapterId === focusEl.dataset.chapterId &&
        anchorEl.dataset.bid &&
        anchorEl.dataset.chapterId
      ) {
        const aRaw = Number(anchorEl.dataset.sliceStart ?? 0) + offsetInPara(anchorEl, sel.anchorNode!, sel.anchorOffset);
        const fRaw = Number(focusEl.dataset.sliceStart ?? 0) + offsetInPara(focusEl, sel.focusNode!, sel.focusOffset);
        if (aRaw !== fRaw && commitRange(anchorEl.dataset.chapterId, anchorEl.dataset.bid, Math.min(aRaw, fRaw), Math.max(aRaw, fRaw))) {
          return;
        }
      }
    }

    // 3. 当前聚焦段落的选区（未选中时作用于整段）
    if (formatRef.current) {
      formatRef.current(mark);
    } else {
      onToast('请先点击要修改的正文');
    }
  }, [wholeSelected, effectiveBlocksMap, blocksMap, onUpdateChapterBlocks, onToast]);

  // 60fps 间距拖拽（pointermove 原地更新，松手提交重排）
  const startGapDrag = (e: React.PointerEvent<HTMLDivElement>, kind: 'para' | 'break') => {
    if (mode !== 'spacing') return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.classList.add('is-dragging');
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const origVal = kind === 'break' ? book.style.typography.sceneBreakGapPt : book.style.typography.paragraphGapPt;
    let latestVal = origVal;

    const onMove = (ev: PointerEvent) => {
      const deltaPt = Math.round((ev.clientY - startY) / 2.2);
      latestVal = kind === 'break' ? Math.max(4, Math.min(36, origVal + deltaPt)) : Math.max(0, Math.min(18, origVal + deltaPt));
      if (kind === 'break') setLiveDragBreakGap(latestVal);
      else setLiveDragParaGap(latestVal);
    };
    const onUp = () => {
      handle.classList.remove('is-dragging');
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      if (kind === 'break') setLiveDragBreakGap(null);
      else setLiveDragParaGap(null);
      onUpdateSpacing(kind, latestVal);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  // 60fps 零遮挡装饰图拖拽（拾起 0.86 缩放 + 置顶，松手弹性回落原层级）
  const startDecorDrag = (e: React.PointerEvent<HTMLDivElement>, layer: DecorationLayer) => {
    if (mode !== 'decor' || layer.locked) return;
    if ((e.target as HTMLElement).closest('.decor-resize-handle')) return;
    e.preventDefault();
    onSelectDecor(layer.id);
    const node = e.currentTarget;
    const pageEl = (grid.isFold ? node.closest('.book-spread') : node.closest('.page-sheet')) as HTMLElement | null;
    if (!pageEl) return;

    node.classList.add('is-dragging');
    node.style.zIndex = '40';
    node.setPointerCapture(e.pointerId);

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = layer.xPct;
    const origY = layer.yPct;
    let curX = origX;
    let curY = origY;

    let pickupAnim: Animation | null = null;
    if (!prefersReducedMotion()) {
      pickupAnim = node.animate(
        [
          { transform: `rotate(${layer.rotationDeg}deg) scale(1)` },
          { transform: `rotate(${layer.rotationDeg}deg) scale(0.86)` },
        ],
        { duration: 160, easing: EASE_OUT, fill: 'forwards' },
      );
    }

    const onMove = (ev: PointerEvent) => {
      const rc = pageEl.getBoundingClientRect();
      curX = Math.max(-30, Math.min(95, +(origX + ((ev.clientX - startX) / rc.width) * 100).toFixed(1)));
      curY = Math.max(-30, Math.min(95, +(origY + ((ev.clientY - startY) / rc.height) * 100).toFixed(1)));
      node.style.left = `${curX}%`;
      node.style.top = `${curY}%`;
      node.classList.toggle('is-unsafe', layer.sizeMm < 120 && (curX < 5 || curX > 84 || curY < 5 || curY > 86));
    };

    const restZ = layer.zLayer === 'underlay' ? '0' : '20';
    const onUp = () => {
      node.classList.remove('is-dragging');
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
      if (pickupAnim) {
        pickupAnim.cancel();
        pickupAnim = null;
      }
      if (!prefersReducedMotion()) {
        const anim = node.animate(
          [
            { transform: `rotate(${layer.rotationDeg}deg) scale(0.86)` },
            { transform: `rotate(${layer.rotationDeg}deg) scale(1)` },
          ],
          { duration: getMotionDuration(300, 'pointer'), easing: EASE_OUT },
        );
        anim.onfinish = () => {
          node.style.transform = `rotate(${layer.rotationDeg}deg)`;
          node.style.zIndex = restZ;
        };
      } else {
        node.style.zIndex = restZ;
      }
      onUpdateDecorPos(layer.id, curX, curY);
    };

    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
  };

  // 60fps 画布角点直接拖拽缩放装饰图（原地改尺寸 + 实时 mm 角标，松手提交）
  const startDecorResize = (e: React.PointerEvent<HTMLDivElement>, layer: DecorationLayer) => {
    if (mode !== 'decor' || layer.locked) return;
    e.preventDefault();
    e.stopPropagation();
    onSelectDecor(layer.id);
    const handle = e.currentTarget;
    const itemEl = handle.closest('.decor-item') as HTMLElement | null;
    if (!itemEl) return;

    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const origMm = layer.sizeMm;
    let curMm = origMm;
    let lastRenderedMm = origMm;
    let rafId: number | null = null;

    const flush = () => {
      rafId = null;
      if (curMm !== lastRenderedMm) {
        lastRenderedMm = curMm;
        setLiveResizeBadge({ layerId: layer.id, sizeMm: curMm });
      }
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const deltaPx = (dx + dy) * 0.65;
      curMm = Math.max(8, Math.min(420, Math.round(origMm + deltaPx / mm)));
      if (rafId === null) {
        rafId = requestAnimationFrame(flush);
      }
    };

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
      setLiveResizeBadge(null);
      if (curMm !== origMm) {
        onUpdateDecorSize(layer.id, curMm);
      }
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  // 复用「调装饰」角点拖拽缩放体验，60fps 直接调节插图占版心宽度（%）
  const startIllustrationResize = (
    e: React.PointerEvent<HTMLDivElement>,
    chapterId: string,
    blockId: string,
    origPct: number,
  ) => {
    if (mode !== 'decor') return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const figEl = handle.closest('figure') as HTMLElement | null;
    if (!figEl) return;
    const containerW = Math.max(80, figEl.getBoundingClientRect().width);

    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    let curPct = origPct;

    const onMove = (ev: PointerEvent) => {
      const deltaPx = (ev.clientX - startX) * 0.75 + (ev.clientY - startY) * 0.35;
      curPct = Math.max(25, Math.min(100, Math.round(origPct + (deltaPx / containerW) * 100)));
      setLiveImgResize({ blockId, widthPercent: curPct });
    };

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setLiveImgResize(null);
      if (curPct !== origPct) {
        const nextBlocks = (blocksMap[chapterId] ?? []).map((b) =>
          b.id === blockId ? { ...b, widthPercent: curPct } : b,
        );
        onUpdateChapterBlocks(chapterId, nextBlocks);
      }
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  // 格式化页码
  const fmtPageNum = (n: number) => {
    const f = book.style.headerFooter.pageNumFmt;
    if (f === 'dash') return `— ${n} —`;
    if (f === 'pad') return String(n).padStart(2, '0');
    if (f === 'cn') return CN_NUMS[n] ?? String(n);
    return String(n);
  };

  const getHeaderBorder = () => {
    const st = book.style.headerFooter.headerLineStyle;
    if (st === 'none') return 'none';
    if (st === 'dashed') return `0.6px dashed ${book.style.typography.accentColor}88`;
    if (st === 'double') return `2px double ${book.style.typography.accentColor}66`;
    return '0.5px solid #d5d0c6';
  };

  const renderDecorNodes = (
    pageNumber: number,
    masterClass: PageMasterClass,
    chapterId?: string,
    chapterTags?: string[],
  ) =>
    book.decorLayers
      .filter(
        (layer) =>
          layer.visible &&
          matchesPageScope(layer.scope, { pageNumber, masterClass, chapterId, chapterTags }),
      )
      .slice()
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((layer) => {
        const badgeMm = liveResizeBadge?.layerId === layer.id ? liveResizeBadge.sizeMm : null;
        const effectiveMm = badgeMm ?? layer.sizeMm;
        const sizePx = +(effectiveMm * mm).toFixed(1);
        const unsafe = isDecorUnsafe(layer);
        const selected = activeDecorId === layer.id;
        return (
          <div
            key={`${layer.id}-p${pageNumber}`}
            onPointerDown={(e) => startDecorDrag(e, layer)}
            className={`decor-item absolute ${layer.zLayer === 'underlay' ? 'z-0' : 'z-20'} ${selected ? 'is-selected' : ''} ${unsafe ? 'is-unsafe' : ''}`}
            style={{
              left: `${layer.xPct}%`,
              top: `${layer.yPct}%`,
              width: 'max-content',
              opacity: layer.opacity,
              transform: `rotate(${layer.rotationDeg}deg)`,
            }}
          >
            {decorUploadUrls[layer.assetId] ? (
              <img
                data-decor-scalable
                src={decorUploadUrls[layer.assetId]}
                alt={layer.name}
                draggable={false}
                style={{ width: `${sizePx}px`, maxWidth: 'none', height: 'auto', display: 'block', pointerEvents: 'none' }}
              />
            ) : layer.assetId === 'builtin:route-badge' ? (
              <div
                data-decor-scalable
                className="px-2 py-0.5 rounded-sm border font-en-serif tracking-[0.18em] flex items-center gap-1.5 bg-[#FAF9F6]/85 whitespace-nowrap"
                style={{
                  width: `${Math.max(15 * mm, sizePx * 1.4).toFixed(1)}px`,
                  fontSize: `${Math.max(6.5, effectiveMm * 0.42) * 0.352778 * mm}px`,
                  color: book.style.typography.accentColor,
                  borderColor: book.style.typography.accentColor,
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: book.style.typography.accentColor }} />
                STA.01
              </div>
            ) : (
              <svg data-decor-scalable width={sizePx} height={sizePx} viewBox="0 0 48 48" fill="none">
                <path
                  d="M4 24C14 24 24 14 24 4C24 14 34 24 44 24C34 24 24 34 24 44C24 34 14 24 4 24Z"
                  stroke={book.style.typography.accentColor}
                  strokeWidth="1"
                />
                <circle cx="24" cy="24" r="3.5" stroke={book.style.typography.accentColor} strokeWidth="1" />
              </svg>
            )}
            {/* 画布右下角直接拖拽缩放手柄 */}
            <div
              onPointerDown={(e) => startDecorResize(e, layer)}
              title="拖拽缩放图片尺寸"
              className="decor-resize-handle absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-violet-600 border-2 border-white shadow cursor-nwse-resize items-center justify-center text-[8px] text-white"
            >
              ⤡
            </div>
            {badgeMm !== null && (
              <div className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-violet-700 text-white text-[9px] font-mono whitespace-nowrap pointer-events-none">
                {badgeMm} mm
              </div>
            )}
          </div>
        );
      });

  const renderGuides = (isRight: boolean) => showGuides && (
    <PageGuides style={book.style} grid={grid} mm={mm} isRight={isRight}
      insideBleedMm={insideBleedMm} outsideBleedMm={outsideBleedMm} />
  );

  const renderBodyPage = (pageObj: PaginatedPage | null, isRight: boolean, skipDecor = false) => {
    const r = book.style.roles;
    const bodyPx = +(r.body.fontSizePt * 0.352778 * mm).toFixed(2);
    const paraGapPx = +(effectiveParaGap * 0.352778 * mm).toFixed(1);
    const gapPx = +(effectiveBreakGap * 0.352778 * mm).toFixed(1);
    const headPx = +(r.header.fontSizePt * 0.352778 * mm).toFixed(2);
    const footPx = +(r.footnote.fontSizePt * 0.352778 * mm).toFixed(2);
    const pageNumPx = +(r.pageNum.fontSizePt * 0.352778 * mm).toFixed(2);
    const chNumPx = +(r.chapterNum.fontSizePt * 0.352778 * mm).toFixed(2);
    const chTitlePx = +(r.chapterTitle.fontSizePt * 0.352778 * mm).toFixed(2);
    const chAuthorPx = +(r.chapterAuthor.fontSizePt * 0.352778 * mm).toFixed(2);
    const secNumPx = +(r.sectionNum.fontSizePt * 0.352778 * mm).toFixed(2);
    const secTitlePx = +(r.sectionTitle.fontSizePt * 0.352778 * mm).toFixed(2);

    const inner = (insideBleedMm + book.style.margins.insideMm) * mm;
    const outer = (outsideBleedMm + book.style.margins.outsideMm) * mm;
    const mirrored = book.style.margins.mirrorOddEven;
    const boxL = !mirrored || isRight ? inner : outer;
    const boxR = !mirrored || isRight ? outer : inner;
    const boxT = +((grid.bleedMm + book.style.margins.topMm) * mm).toFixed(2);
    const boxB = +((grid.bleedMm + book.style.margins.bottomMm) * mm).toFixed(2);

    if (!pageObj || pageObj.isBlankPad) {
      const isFoldCoverReserve = pageObj?.chapterId === '__fold-cover__';
      return (
        <div
          className="page-inner relative z-10 h-full flex flex-col items-center justify-center gap-1 tracking-[0.2em] text-[#9b958b] font-serif-sc"
          style={{ fontSize: `${headPx}px` }}
        >
          <span>
            {isFoldCoverReserve
              ? '第 1 折 · 封面预留'
              : pageObj?.isBlankPad
                ? '空白补页（送印计页）'
                : '空白尾页'}
          </span>
          {pageObj?.isBlankPad && !isFoldCoverReserve && (
            <span className="font-mono text-[10px] tracking-normal">p.{pageObj.pageNumber}</span>
          )}
        </div>
      );
    }

    if (pageObj.isColophonPage) {
      return renderColophonPage(isRight, pageObj.pageNumber, pageObj.masterClass);
    }

    const headY = +((grid.bleedMm + Math.max(7, book.style.margins.topMm - 11)) * mm).toFixed(1);
    const footY = +((grid.bleedMm + Math.max(6, book.style.margins.bottomMm - 12)) * mm).toFixed(1);
    const headerText = isRight
      ? book.style.headerFooter.headerOddMode === 'none'
        ? ''
        : book.style.headerFooter.headerOddMode === 'custom'
          ? book.style.headerFooter.headerOddCustom
          : pageObj.chapterTitle
      : book.style.headerFooter.headerEven;

    const pNumAlign =
      book.style.headerFooter.pageNumPos === 'center'
        ? 'center'
        : book.style.headerFooter.pageNumPos === 'inside'
          ? isRight
            ? 'left'
            : 'right'
          : isRight
            ? 'right'
            : 'left';

    const bodyFontClass = getFontCssClass(r.body.fontId, allFonts);
    const titleFontClass = getFontCssClass(r.chapterTitle.fontId, allFonts);
    const secNumClass = getFontCssClass(r.sectionNum.fontId, allFonts);
    const headerFontClass = getFontCssClass(r.header.fontId, allFonts);
    const pageNumFontClass = getFontCssClass(r.pageNum.fontId, allFonts);
    const quoteFontClass = getFontCssClass(r.quote.fontId, allFonts);
    const quotePx = +(r.quote.fontSizePt * 0.352778 * mm).toFixed(2);
    const fnClass = getFontCssClass(r.footnote.fontId, allFonts);
    const seenNotes = new Set<number>();
    const notes = [...(pageObj.prefaceBlocks ?? []), ...pageObj.columns.flat()].flatMap(item => {
      if (!item.raw.includes('[^')) return [];
      const refs = effectiveBlocksMap[item.chapterId]?.find(b => b.id === item.blockId)?.footnotes;
      return Array.from(item.raw.matchAll(/\[\^(\d+)\]/g), m => Number(m[1]))
        .filter(n => {
          if (seenNotes.has(n)) return false;
          if (mode !== 'text' && !refs?.[n]) return false;
          seenNotes.add(n);
          return true;
        })
        .map(n => ({ id: n, mark: footnoteMark(n, book.style.headerFooter.footnoteStyle), text: refs?.[n] ?? '' }));
    });

    const renderItems = (items: PaginatedPage['columns'][number]) => items.map((item, idx) => {
    const prev = idx > 0 ? items[idx - 1] : null;
    const showParaHandle = prev && prev.type === 'paragraph' && item.type === 'paragraph';

    if (item.type === 'chapter-header') {
      const isRoute = book.style.templateId === 'route-modern';
      const isEditorial = book.style.templateId === 'editorial-sans';
      const isDual = book.style.templateId === 'dual-column';
      const chNumAlign = r.chapterNum.align === 'justify' ? 'left' : r.chapterNum.align;
      const chTitleAlign = r.chapterTitle.align === 'justify' ? 'left' : r.chapterTitle.align;
      const chAuthorAlign = r.chapterAuthor.align === 'justify' ? 'left' : r.chapterAuthor.align;
      const offsetStyle = (off?: { dx: number; dy: number }) =>
        off && (off.dx || off.dy) ? `translate(${(off.dx * mm).toFixed(2)}px, ${(off.dy * mm).toFixed(2)}px)` : undefined;
      return (
        <div
          key={item.blockId}
          style={{
            marginBottom: `${(5.5 * mm).toFixed(1)}px`,
            textAlign: chTitleAlign,
          }}
        >
          {isEditorial && (
            <div
              className="mb-2"
              style={{
                width: `${(10 * mm).toFixed(1)}px`,
                height: '2.5px',
                background: book.style.typography.accentColor,
                marginLeft: chTitleAlign === 'center' ? 'auto' : chTitleAlign === 'right' ? 'auto' : 0,
                marginRight: chTitleAlign === 'center' ? 'auto' : 0,
              }}
            />
          )}
          {item.number && (
            <div
              className={getFontCssClass(r.chapterNum.fontId, allFonts)}
              style={{
                fontSize: `${chNumPx}px`,
                color: r.chapterNum.color,
                fontWeight: r.chapterNum.fontWeight,
                textAlign: chNumAlign,
                letterSpacing: `${r.chapterNum.trackingEm ?? 0.24}em`,
                transform: offsetStyle(r.chapterNum.offsetMm),
              }}
            >
              {item.number}
            </div>
          )}
          <div
            className={`${titleFontClass} mt-0.5`}
            style={{
              fontSize: `${chTitlePx}px`,
              color: r.chapterTitle.color,
              fontWeight: r.chapterTitle.fontWeight,
              textAlign: chTitleAlign,
              letterSpacing: `${r.chapterTitle.trackingEm ?? 0.12}em`,
              whiteSpace: 'pre-line',
              transform: offsetStyle(r.chapterTitle.offsetMm),
            }}
          >
            {item.title}
          </div>
          {item.subtitle && (
            <div
              className={`mt-0.5 ${getFontCssClass(r.chapterAuthor.fontId, allFonts)}`}
              style={{ fontSize: `${Math.max(chAuthorPx, chTitlePx * 0.65)}px`, color: r.chapterAuthor.color, textAlign: chTitleAlign }}
            >
              {item.subtitle}
            </div>
          )}
          {item.author && (
            <div
              className={`mt-1 ${getFontCssClass(r.chapterAuthor.fontId, allFonts)}`}
              style={{
                fontSize: `${chAuthorPx}px`,
                color: r.chapterAuthor.color,
                fontWeight: r.chapterAuthor.fontWeight,
                textAlign: chAuthorAlign,
                letterSpacing: r.chapterAuthor.trackingEm ? `${r.chapterAuthor.trackingEm}em` : undefined,
                transform: offsetStyle(r.chapterAuthor.offsetMm),
              }}
            >
              文 / {item.author}
            </div>
          )}
          {isRoute && (
            <div className="flex items-center gap-1.5 mt-2 max-w-[68%]">
              <span
                className="w-1.5 h-1.5 rounded-full border shrink-0"
                style={{ borderColor: book.style.typography.accentColor }}
              />
              <div
                className="flex-1 border-b border-dashed"
                style={{ borderColor: book.style.typography.accentColor }}
              />
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: book.style.typography.accentColor }}
              />
            </div>
          )}
          {isDual && (
            <div
              className="mx-auto mt-2"
              style={{
                width: `${(24 * mm).toFixed(1)}px`,
                borderTop: `1px solid ${book.style.typography.accentColor}66`,
                borderBottom: `0.5px solid ${book.style.typography.accentColor}44`,
                height: '3px',
              }}
            />
          )}
        </div>
      );
    }

    if (item.type === 'section') {
      const secTopPx = idx === 0 ? 0 : +(18 * 0.352778 * mm).toFixed(1);
      const secBotPx = +(10 * 0.352778 * mm).toFixed(1);
      return (
        <div
          key={item.blockId}
          data-bid={item.blockId}
          className="flex items-baseline"
          style={{
            marginTop: `${secTopPx}px`,
            marginBottom: `${secBotPx}px`,
            justifyContent:
              r.sectionTitle.align === 'center'
                ? 'center'
                : r.sectionTitle.align === 'right'
                  ? 'flex-end'
                  : 'flex-start',
          }}
        >
          {item.number && (
            <span
              className={`${secNumClass} leading-none mr-2`}
              style={{
                fontSize: `${secNumPx}px`,
                color: r.sectionNum.color,
                fontWeight: r.sectionNum.fontWeight,
              }}
            >
              {item.number}
            </span>
          )}
          <span
            className={getFontCssClass(r.sectionTitle.fontId, allFonts)}
            style={{
              fontSize: `${secTitlePx}px`,
              color: r.sectionTitle.color,
              fontWeight: r.sectionTitle.fontWeight,
            }}
          >
            {item.title ?? item.raw}
          </span>
        </div>
      );
    }

    if (item.type === 'scene-break') {
      const sym = book.style.typography.sceneBreakSymbol;
      const removeSceneBreak = (ev: React.MouseEvent) => {
        ev.stopPropagation();
        const nextBlocks = (blocksMap[item.chapterId] ?? []).filter((b) => b.id !== item.blockId);
        onUpdateChapterBlocks(item.chapterId, nextBlocks);
        onToast('已移除此处场景转场（可用 Ctrl+Z 撤销）');
      };
      return (
        <div
          key={item.blockId}
          onPointerDown={(e) => startGapDrag(e, 'break')}
          className="v-gap-handle group text-center"
          style={{ padding: `${gapPx}px 0`, fontSize: secTitlePx }}
        >
          <div className="gap-bar absolute inset-x-0 top-0 border-t border-dashed border-sky-500/80 pointer-events-none" />
          <div className="gap-bar absolute inset-x-0 bottom-0 border-b border-dashed border-sky-500/80 pointer-events-none" />
          <div className="gap-bar absolute right-0 top-1/2 -translate-y-1/2 text-[8px] font-mono text-sky-600 bg-white/95 px-1 rounded pointer-events-none">
            ↕ 转场 {effectiveBreakGap}pt
          </div>
          {(mode === 'text' || mode === 'spacing') && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={removeSceneBreak}
              title="移除此处场景转场"
              className="pointer-events-auto absolute left-0 top-1/2 -translate-y-1/2 z-20 opacity-60 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded bg-white/95 border border-stone-300 text-[9px] text-stone-600 hover:text-red-600 hover:border-red-300 shadow-2xs transition cursor-pointer"
            >
              × 移除转场
            </button>
          )}
          {sym === '' ? (
            <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 opacity-40 text-[9px] font-mono text-sky-600">
              {showGuides || mode === 'spacing' ? '[ 纯空行转场 ]' : '\u00A0'}
            </span>
          ) : sym === '—' ? (
            <div
              className="mx-auto"
              style={{ width: `${(18 * mm).toFixed(1)}px`, height: '0.75px', background: `${book.style.typography.accentColor}aa` }}
            />
          ) : (
            <span style={{ fontSize: `${secTitlePx}px`, color: book.style.typography.accentColor, letterSpacing: '0.18em' }}>
              {sym}
            </span>
          )}
        </div>
      );
    }

    if (item.type === 'letter' || item.type === 'poem') {
      const padY = +(8 * 0.352778 * mm).toFixed(1);
      const removeQuoteBlock = (ev: React.MouseEvent) => {
        ev.stopPropagation();
        const nextBlocks = (blocksMap[item.chapterId] ?? []).filter((b) => b.id !== item.blockId);
        onUpdateChapterBlocks(item.chapterId, nextBlocks);
        onToast(`已移除${item.title === 'AO3-META' ? ' AO3 标签档案框' : item.title ? ` ${item.title}` : '引文块'}（可用 Ctrl+Z 撤销）`);
      };
      const deleteBtn = mode === 'text' && (
        <button
          type="button"
          onClick={removeQuoteBlock}
          title="删除此块（可用 Ctrl+Z 撤销）"
          className="absolute top-1 right-1 z-20 opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded bg-white/95 border border-stone-300 text-[9px] text-stone-600 hover:text-red-600 hover:border-red-300 shadow-2xs transition cursor-pointer"
        >
          × 删除
        </button>
      );

      if (item.type === 'letter' && item.title === 'AO3-META') {
        const metaPx = Math.max(7, +(quotePx * 0.86).toFixed(2));
        const rows = item.raw
          .split(/\r?\n/)
          .map((line) => line.replace(/\s+([,;:.!?])/g, '$1').trim())
          .filter(Boolean);
        return (
          <div
            key={item.blockId}
            data-bid={item.blockId}
            className={`group relative ${quoteFontClass}`}
            style={{
              marginTop: `${+(2 * 0.352778 * mm).toFixed(1)}px`,
              marginBottom: `${+(10 * 0.352778 * mm).toFixed(1)}px`,
              padding: `${+(8 * 0.352778 * mm).toFixed(1)}px ${+(10 * 0.352778 * mm).toFixed(1)}px`,
              border: '0.75px solid #cccccc',
              fontSize: `${metaPx}px`,
              lineHeight: 1.5,
              color: r.quote.color,
              fontWeight: r.quote.fontWeight,
              letterSpacing: r.quote.trackingEm ? `${r.quote.trackingEm}em` : undefined,
              display: 'grid',
              gridTemplateColumns: 'minmax(72px, 26%) minmax(0, 1fr)',
              gap: `${+(4 * 0.352778 * mm).toFixed(1)}px ${+(10 * 0.352778 * mm).toFixed(1)}px`,
            }}
          >
            {deleteBtn}
            {rows.map((line, rIdx) => {
              const colonIdx = line.indexOf(':');
              if (colonIdx > 0) {
                const label = line.slice(0, colonIdx + 1).trim();
                const val = line.slice(colonIdx + 1).trim();
                const isWarning = /^archive warning:/i.test(label);
                const isLinkTag = !/^(language|stats):/i.test(label);
                return (
                  <div key={rIdx} className="contents">
                    <span className={`whitespace-nowrap ${isWarning ? 'font-bold' : ''}`}>{label}</span>
                    <span className={`min-w-0 break-words ${isWarning ? 'font-bold' : ''}`}>
                      {isLinkTag ? (
                        <span style={{ borderBottom: '0.75px dotted #999999' }}>{val}</span>
                      ) : (
                        val
                      )}
                    </span>
                  </div>
                );
              }
              return (
                <div key={rIdx} className="contents">
                  <span />
                  <span className="min-w-0 break-words">{line}</span>
                </div>
              );
            })}
          </div>
        );
      }

      const commitQuoteEdit = (nextRaw: string) => {
        setEditingQuoteId(null);
        const chBlocks = [...(blocksMap[item.chapterId] ?? [])];
        const bIdx = chBlocks.findIndex((b) => b.id === item.blockId);
        if (bIdx < 0) return;
        const trimmed = nextRaw.replace(/\r\n/g, '\n').trim();
        if (trimmed === chBlocks[bIdx].raw) return;
        if (!trimmed) {
          chBlocks.splice(bIdx, 1);
        } else {
          chBlocks[bIdx] = { ...chBlocks[bIdx], raw: trimmed };
        }
        onUpdateChapterBlocks(item.chapterId, chBlocks);
      };

      const isEditingThisQuote = mode === 'text' && editingQuoteId === item.blockId;

      if (item.type === 'letter' && (item.title === 'Summary' || item.title === 'Notes')) {
        return (
          <div
            key={item.blockId}
            data-bid={item.blockId}
            className={`group relative ${quoteFontClass}`}
            style={{
              marginTop: `${+(6 * 0.352778 * mm).toFixed(1)}px`,
              marginBottom: `${+(12 * 0.352778 * mm).toFixed(1)}px`,
              color: r.quote.color,
              fontWeight: r.quote.fontWeight,
              fontSize: `${quotePx}px`,
              letterSpacing: r.quote.trackingEm ? `${r.quote.trackingEm}em` : undefined,
              lineHeight: 1.6,
            }}
          >
            {deleteBtn}
            <div
              className={quoteFontClass}
              style={{
                fontSize: `${+(quotePx * 1.04).toFixed(2)}px`,
                color: r.quote.color,
                paddingBottom: '2px',
                marginBottom: '5px',
                borderBottom: '0.75px solid #cccccc',
              }}
            >
              {item.title}:
            </div>
            {isEditingThisQuote ? (
              <div
                key="editing"
                contentEditable="plaintext-only"
                suppressContentEditableWarning
                ref={(el) => {
                  if (el && document.activeElement !== el) {
                    el.focus();
                  }
                }}
                onBlur={(e) => commitQuoteEdit(e.currentTarget.innerText)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingQuoteId(null);
                  }
                }}
                className="block-editable outline-none"
                style={{
                  paddingLeft: '0.4em',
                  textAlign: r.quote.align,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {item.raw}
              </div>
            ) : (
              <div
                key="viewing"
                onClick={() => {
                  if (mode === 'text') setEditingQuoteId(item.blockId);
                }}
                className={mode === 'text' ? 'block-editable cursor-text' : undefined}
                style={{
                  paddingLeft: '0.4em',
                  textAlign: r.quote.align,
                  whiteSpace: 'pre-wrap',
                }}
              >
                <InlineMarkdownSlice raw={item.raw} styleOpts={buildInlineRenderStyle(quotePx)} />
              </div>
            )}
          </div>
        );
      }

      const isAo3Quote = item.type === 'letter' && book.style.templateId === 'ao3-classic';
      return (
        <div
          key={item.blockId}
          data-bid={item.blockId}
          className={`group relative ${quoteFontClass}`}
          style={{
            padding: item.type === 'poem' ? `${padY}px 1.5em` : isAo3Quote ? `${padY}px 0.8em ${padY}px 1.1em` : `${padY}px 1em ${padY}px 2em`,
            marginLeft: isAo3Quote ? '0.6em' : undefined,
            borderLeft: isAo3Quote ? `1.5px solid ${book.style.typography.accentColor}77` : undefined,
            fontSize: `${quotePx}px`,
            lineHeight: book.style.typography.leadingRatio,
            color: r.quote.color,
            fontWeight: r.quote.fontWeight,
            textAlign: item.type === 'poem' && r.quote.align === 'justify' ? 'left' : r.quote.align,
            letterSpacing: r.quote.trackingEm ? `${r.quote.trackingEm}em` : undefined,
            whiteSpace: 'pre-wrap',
          }}
        >
          {deleteBtn}
          {isEditingThisQuote ? (
            <div
              key="editing"
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              ref={(el) => {
                if (el && document.activeElement !== el) {
                  el.focus();
                }
              }}
              onBlur={(e) => commitQuoteEdit(e.currentTarget.innerText)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingQuoteId(null);
                }
              }}
              className="block-editable outline-none"
            >
              {item.raw}
            </div>
          ) : (
            <div
              key="viewing"
              onClick={() => {
                if (mode === 'text') setEditingQuoteId(item.blockId);
              }}
              className={mode === 'text' ? 'block-editable cursor-text' : undefined}
            >
              <InlineMarkdownSlice raw={item.raw} styleOpts={buildInlineRenderStyle(quotePx)} />
            </div>
          )}
          {item.signature && <div className="text-right mt-1">{item.signature}</div>}
          {item.date && <div className="text-right opacity-70 text-[0.9em]">{item.date}</div>}
        </div>
      );
    }

    if (item.type === 'image') {
      const imgUrl = item.assetId ? decorUploadUrls[item.assetId] : undefined;
      const { width: baseWidthPct, maxHeight } = illustrationBox(grid, item, r.footnote.fontSizePt);
      const widthPct = liveImgResize?.blockId === item.blockId ? liveImgResize.widthPercent : baseWidthPct;
      const artistText = item.artist?.trim() ?? '';
      const artistDisplay = artistText ? (artistText.startsWith('@') ? artistText : `插图 / ${artistText}`) : '';
      const removeImage = (ev: React.MouseEvent) => {
        ev.stopPropagation();
        const nextBlocks = (blocksMap[item.chapterId] ?? []).filter((b) => b.id !== item.blockId);
        onUpdateChapterBlocks(item.chapterId, nextBlocks);
        onToast('已移除插图（可用 Ctrl+Z 撤销）');
      };
      return (
        <figure
          key={item.blockId}
          data-bid={item.blockId}
          className={`group relative flex flex-col items-center ${item.fullPage ? 'h-full justify-center' : ''}`}
          style={{ paddingBlock: item.fullPage ? 0 : 8 * 0.352778 * mm, overflowWrap: 'anywhere' }}
        >
          {(mode === 'text' || mode === 'decor') && (
            <div className="absolute top-1 right-1 z-20 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
              {onEditIllustration && (
                <button
                  type="button"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onEditIllustration(item.chapterId, item.blockId);
                  }}
                  className="px-1.5 py-0.5 rounded bg-white/95 border border-stone-300 text-[9px] text-stone-700 hover:border-stone-900 shadow-2xs cursor-pointer"
                >
                  编辑
                </button>
              )}
              <button
                type="button"
                onClick={removeImage}
                className="px-1.5 py-0.5 rounded bg-white/95 border border-stone-300 text-[9px] text-stone-600 hover:text-red-600 hover:border-red-300 shadow-2xs cursor-pointer"
              >
                × 移除
              </button>
            </div>
          )}
          <div
            className={`relative flex items-center justify-center ${
              mode === 'decor' ? 'ring-1 ring-dashed ring-sky-400/80 rounded-xs' : ''
            }`}
            style={{ width: `${widthPct}%` }}
          >
            {imgUrl ? (
              <img
                src={imgUrl}
                alt={item.caption ?? ''}
                className="w-full h-auto block select-none"
                style={{
                  maxHeight: maxHeight * mm,
                  objectFit: 'contain',
                }}
              />
            ) : (
              <div
                className={`w-full border border-dashed border-stone-300 text-stone-400 text-center px-2 flex items-center justify-center ${
                  item.fullPage ? 'py-16' : 'py-4'
                }`}
                style={{ fontSize: `${footPx}px` }}
              >
                {item.caption || (item.fullPage ? '独立插图页占位' : '插图占位')}
              </div>
            )}
            {mode === 'decor' && (
              <>
                <div
                  role="presentation"
                  title="拖动角点缩放插图宽度"
                  onPointerDown={(ev) => startIllustrationResize(ev, item.chapterId, item.blockId, baseWidthPct)}
                  className="decor-resize-handle absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-sky-600 shadow-sm cursor-nwse-resize z-30"
                />
                {liveImgResize?.blockId === item.blockId && (
                  <span className="absolute -bottom-5 right-0 px-1.5 py-0.5 rounded bg-stone-900 text-white text-[9px] font-mono z-30 pointer-events-none">
                    宽 {widthPct}%
                  </span>
                )}
              </>
            )}
          </div>
          {item.caption && (
            <figcaption className={`${fnClass} mt-1.5 text-center`} style={{ fontSize: `${footPx}px`, color: r.footnote.color }}>
              {item.caption}
            </figcaption>
          )}
          {artistDisplay && (
            <div
              className={`${fnClass} text-center opacity-75 ${item.caption ? 'mt-0.5' : 'mt-1.5'}`}
              style={{ fontSize: `${Math.max(7, +(footPx * 0.92).toFixed(1))}px`, color: r.footnote.color }}
            >
              {artistDisplay}
            </div>
          )}
        </figure>
      );
    }

    const storedParagraph = blocksMap[item.chapterId]?.find(b => b.id === item.blockId);
    const liveParagraph = effectiveBlocksMap[item.chapterId]?.find(b => b.id === item.blockId);
    if (!storedParagraph || !liveParagraph) return null;
    const isWholeSel = wholeSelected?.chapterId === item.chapterId && wholeSelected?.blockId === item.blockId;
    return (
      <div key={`${item.blockId}-${item.sliceStart}`} className="group relative">
        {mode === 'text' && onInsertIllustrationAfter && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onInsertIllustrationAfter(item.chapterId, item.blockId);
            }}
            title="在此段后插入插图或轻小说独立插图页"
            className="absolute right-0 -bottom-2 z-20 opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded bg-white/95 border border-stone-300 text-[9px] text-stone-600 hover:text-stone-900 hover:border-stone-900 shadow-2xs transition cursor-pointer"
          >
            + 此段后插图
          </button>
        )}
        {showParaHandle && (
          <div
            onPointerDown={(e) => startGapDrag(e, 'para')}
            className="v-gap-handle flex items-center justify-center"
            style={{ height: `${paraGapPx}px` }}
          >
            <div className="gap-bar w-full flex items-center gap-1 pointer-events-none">
              <div className="flex-1 border-t border-dashed border-sky-500/80" />
              <span className="text-[8px] font-mono text-sky-600 bg-white/95 px-1 rounded">
                ↕ 段距 {effectiveParaGap}pt
              </span>
              <div className="flex-1 border-t border-dashed border-sky-500/80" />
            </div>
          </div>
        )}
        <ParagraphEditor
          bookId={book.id} chapterId={item.chapterId} blocks={blocksMap[item.chapterId]}
          block={storedParagraph} raw={liveParagraph.raw} start={item.sliceStart} end={item.sliceEnd}
          editable={mode === 'text'} isWholeSelected={isWholeSel}
          formatRef={formatRef} transferringFocusRef={transferringFocusRef}
          onLiveDraft={handleLiveDraft}
          onSelectWholeParagraph={setWholeSelected}
          onNavigateSlice={handleNavigateSlice}
          onFormatExternal={applyFormat}
          renderOpts={buildInlineRenderStyle(bodyPx)}
          onCommit={(next, target) => {
            pendingPosition.current = target ?? null;
            onUpdateChapterBlocks(item.chapterId, next);
          }}
          className={`prose-cn block-editable ${bodyFontClass}`}
          style={{
            fontSize: `${bodyPx}px`,
            lineHeight: book.style.typography.leadingRatio,
            textIndent: `${item.isContinuation ? 0 : book.style.typography.firstLineIndentEm}em`,
            color: r.body.color,
            fontWeight: r.body.fontWeight,
            textAlign: r.body.align,
            letterSpacing: r.body.trackingEm ? `${r.body.trackingEm}em` : undefined,
          }}
        />
      </div>
    );
    });

    return (
      <>
        <div className="page-inner relative z-10 h-full">
          {book.style.headerFooter.showHeader && !pageObj.isChapterStart && !pageObj.isIllustrationPage && !pageObj.isMetadataPage && !pageObj.hideHeader && headerText.trim().length > 0 && (
            <div
              className={`absolute ${headerFontClass} pb-1 truncate`}
              style={{
                top: `${headY}px`,
                left: `${boxL}px`,
                right: `${boxR}px`,
                fontSize: `${headPx}px`,
                fontWeight: r.header.fontWeight,
                letterSpacing: r.header.trackingEm ? `${r.header.trackingEm}em` : undefined,
                color: r.header.color,
                textAlign: isRight ? 'right' : 'left',
                borderBottom: getHeaderBorder(),
              }}
            >
              {headerText}
            </div>
          )}

          <div
            className="h-full flex flex-col justify-between"
            style={{ padding: `${boxT}px ${boxR}px ${boxB}px ${boxL}px` }}
          >
            {pageObj.isIllustrationPage ? (
              <div className="min-h-0 w-full flex-1 flex flex-col justify-center">
                {renderItems(pageObj.columns[0] ?? [])}
              </div>
            ) : (
              <div className="min-h-0 w-full flex-1">
                {pageObj.heading && renderItems([pageObj.heading])}
                {pageObj.prefaceBlocks && pageObj.prefaceBlocks.length > 0 && (
                  <div className="w-full">{renderItems(pageObj.prefaceBlocks)}</div>
                )}
                <div
                  className="grid items-start"
                  data-page-columns={grid.columns}
                  style={{ gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`, gap: 6 * mm }}
                >
                  {Array.from({ length: grid.columns }, (_, index) => (
                    <div key={index} className="flow-root min-w-0" data-page-column={index + 1}>
                      {renderItems(pageObj.columns[index] ?? [])}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {book.style.headerFooter.showFootnote && notes.length > 0 && (
              <div className="pt-2 w-full">
                <div className="w-1/3 border-t border-[#aaa] mb-1" />
                <div
                  className={fnClass}
                  style={{ fontSize: `${footPx}px`, lineHeight: 1.45, color: r.footnote.color, fontWeight: r.footnote.fontWeight }}
                >
                  {notes.map((note, i) => (
                    <div key={i} className="flex gap-1">
                      {note.mark}
                      {mode === 'text' ? (
                        <input key={note.text} aria-label={`脚注 ${note.id}`} defaultValue={note.text}
                          className="min-w-0 flex-1 bg-transparent outline-none focus:underline"
                          placeholder="填写脚注" onKeyDown={e => {
                            if (e.nativeEvent.isComposing) return;
                            if (e.key === 'Escape') e.currentTarget.value = note.text;
                            if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
                          }}
                          onBlur={e => {
                            const value = e.currentTarget.value.trim();
                            if (value === note.text) return;
                            const next = blocksMap[pageObj.chapterId].map(block => {
                              if (!block.raw.includes(`[^${note.id}]`)) return block;
                              const footnotes = { ...block.footnotes };
                              if (value) footnotes[note.id] = value;
                              else delete footnotes[note.id];
                              return { ...block, footnotes };
                            });
                            onUpdateChapterBlocks(pageObj.chapterId, next);
                          }} />
                      ) : note.text}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {book.style.headerFooter.showPageNum && !pageObj.isIllustrationPage && !pageObj.isMetadataPage && (
            <div
              className={`absolute ${pageNumFontClass}`}
              style={{
                bottom: `${footY}px`,
                left: `${boxL}px`,
                right: `${boxR}px`,
                fontSize: `${pageNumPx}px`,
                fontWeight: r.pageNum.fontWeight,
                letterSpacing: r.pageNum.trackingEm ? `${r.pageNum.trackingEm}em` : undefined,
                color: r.pageNum.color,
                textAlign: pNumAlign,
              }}
            >
              {fmtPageNum(pageObj.pageNumber)}
            </div>
          )}
        </div>
        {!skipDecor && renderDecorNodes(pageObj.pageNumber, pageObj.masterClass, pageObj.chapterId, pageObj.chapterTags)}
        {renderGuides(isRight)}
      </>
    );
  };

  // 刊本信息 / Staff 页渲染（与 Typst 1:1 同步，3 套原创极简版式）
  const renderColophonPage = (isRight: boolean, pageNum = 2, masterClass: PageMasterClass = 'front-toc') => {
    const colophon = book.colophon;
    if (!colophon) return null;
    const rows = getVisibleColophonRows(colophon);
    const r = book.style.roles;
    const inner = (insideBleedMm + book.style.margins.insideMm) * mm;
    const outer = (outsideBleedMm + book.style.margins.outsideMm) * mm;
    const mirrored = book.style.margins.mirrorOddEven;
    const boxL = !mirrored || isRight ? inner : outer;
    const boxR = !mirrored || isRight ? outer : inner;
    const boxT = +((grid.bleedMm + book.style.margins.topMm) * mm).toFixed(2);
    const boxB = +((grid.bleedMm + book.style.margins.bottomMm) * mm).toFixed(2);
    const textFontClass = getFontCssClass(r.quote.fontId, allFonts);
    const headingFontClass = getFontCssClass(r.chapterTitle.fontId, allFonts);
    const basePt = colophon.fontSizePt ?? Math.max(8, r.quote.fontSizePt);
    const rowPx = +(basePt * 0.352778 * mm).toFixed(2);
    const titlePx = +(Math.max(10.5, basePt * 1.35) * 0.352778 * mm).toFixed(2);
    const subPx = +(Math.max(6.8, basePt * 0.78) * 0.352778 * mm).toFixed(2);
    const noticePx = +(Math.max(6.8, basePt * 0.84) * 0.352778 * mm).toFixed(2);
    const accent = book.style.typography.accentColor;

    const isMinimal = colophon.layout === 'minimal';
    const isSidebar = colophon.layout === 'sidebar';
    const vAlign = colophon.verticalAlign ?? 'center';
    const justifyClass =
      vAlign === 'top' ? 'justify-start' : vAlign === 'bottom' ? 'justify-end' : 'justify-center';

    return (
      <>
        <div
          className={`page-inner relative z-10 h-full flex flex-col ${justifyClass} ${isMinimal ? 'items-center' : ''}`}
          style={{ padding: `${boxT}px ${boxR}px ${boxB}px ${boxL}px`, color: r.body.color }}
        >
          <div
            className={isMinimal ? 'w-[82%] max-w-full' : 'w-full'}
            style={{
              paddingTop: vAlign === 'top' ? `${+(8 * mm).toFixed(1)}px` : undefined,
              paddingBottom: vAlign === 'bottom' ? `${+(6 * mm).toFixed(1)}px` : undefined,
            }}
          >
            {(colophon.heading || colophon.subtitle) && (
              <div className={isMinimal ? 'mb-5 text-center' : 'mb-4'}>
                {colophon.subtitle && (
                  <div
                    className="font-en-serif tracking-[0.26em] uppercase opacity-65"
                    style={{ fontSize: `${subPx}px`, color: accent }}
                  >
                    {colophon.subtitle}
                  </div>
                )}
                {colophon.heading && (
                  <div
                    className={`${headingFontClass} font-semibold tracking-[0.12em] mt-0.5`}
                    style={{ fontSize: `${titlePx}px`, color: r.chapterTitle.color }}
                  >
                    {colophon.heading}
                  </div>
                )}
              </div>
            )}

            {rows.length > 0 && (
              <div
                className={textFontClass}
                style={{
                  fontSize: `${rowPx}px`,
                  lineHeight: 1.85,
                  color: r.quote.color,
                  paddingLeft: isSidebar ? `${+(3.5 * mm).toFixed(1)}px` : undefined,
                  borderLeft: isSidebar ? `1.5px solid ${accent}` : undefined,
                  display: 'grid',
                  gridTemplateColumns: 'auto minmax(0, 1fr)',
                  columnGap: `${+(4.5 * mm).toFixed(1)}px`,
                  rowGap: `${+(1.2 * mm).toFixed(1)}px`,
                }}
              >
                {rows.map((row, i) => (
                  <div key={i} className="contents">
                    <span className="whitespace-nowrap opacity-80">
                      {isSidebar ? row.label : `${row.label}：`}
                    </span>
                    <span className="min-w-0 break-words">{row.value}</span>
                  </div>
                ))}
              </div>
            )}

            {colophon.notice && (
              <div
                className={`${textFontClass} opacity-75`}
                style={{
                  marginTop: `${+(6 * mm).toFixed(1)}px`,
                  paddingTop: colophon.layout === 'ruled' ? `${+(4 * mm).toFixed(1)}px` : undefined,
                  borderTop: colophon.layout === 'ruled' ? `0.6px solid ${accent}88` : undefined,
                  fontSize: `${noticePx}px`,
                  lineHeight: 1.65,
                  textAlign: isMinimal ? 'center' : 'left',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {colophon.notice}
              </div>
            )}
          </div>
        </div>
        {renderDecorNodes(pageNum, masterClass)}
        {renderGuides(isRight)}
      </>
    );
  };

  // 目录页渲染
  const renderTocPage = () => {
    const fItem = +(3.4 * mm).toFixed(2);
    const fTiny = +(2.6 * mm).toFixed(2);
    const boxL = +((insideBleedMm + book.style.margins.insideMm) * mm).toFixed(2);
    const boxR = +((grid.bleedMm + book.style.margins.outsideMm) * mm).toFixed(2);
    const boxT = +((grid.bleedMm + book.style.margins.topMm) * mm).toFixed(2);
    const boxB = +((grid.bleedMm + book.style.margins.bottomMm) * mm).toFixed(2);
    const titleFontClass = getFontCssClass(book.style.roles.chapterTitle.fontId, allFonts);

    return (
      <>
        <div className="page-inner relative z-10 h-full" style={{ padding: `${boxT}px ${boxR}px ${boxB}px ${boxL}px` }}>
          {book.style.toc.style === 'modern-serif' ? (
            <div className="h-full flex flex-col justify-between py-2">
              <div>
                <div
                  className="font-en-serif italic leading-none tracking-tight"
                  style={{ fontSize: `${(11.2 * mm).toFixed(1)}px`, color: book.style.typography.accentColor }}
                >
                  {book.style.toc.title}
                </div>
                <div className="flex items-center gap-2 mt-2.5 mb-8">
                  <span className="w-1.5 h-1.5 rounded-full border" style={{ borderColor: book.style.typography.accentColor }} />
                  <div className="flex-1 border-b border-dashed" style={{ borderColor: book.style.typography.accentColor }} />
                  <span className="font-en-serif tracking-[0.22em] text-[#888]" style={{ fontSize: `${fTiny}px` }}>
                    {book.style.toc.subtitle}
                  </span>
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: book.style.typography.accentColor }} />
                </div>
                <div className="space-y-3 font-serif-sc text-[#222]" style={{ fontSize: `${fItem}px` }}>
                  {chapterStarts.filter((c) => !c.hideInToc).map((c, idx) => (
                    <div key={c.chapterId} className="flex justify-between gap-2">
                      <span>
                        {!book.meta.hideChapterNumber && (
                          <span className="font-en-serif mr-2.5 inline-block w-4" style={{ color: book.style.typography.accentColor }}>
                            {c.number || idx + 1}
                          </span>
                        )}
                        {c.title}
                        {book.isAnthology && c.author && <span className="text-[#888] ml-2 text-[0.82em]">· {c.author}</span>}
                      </span>
                      <span className="font-en-serif text-[#777]">{String(c.pageNumber).padStart(2, '0')}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="font-en-serif tracking-[0.2em] text-[#999] uppercase" style={{ fontSize: `${fTiny}px` }}>
                {book.meta.title}
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col justify-between py-2">
              <div>
                <div className="text-center mb-8 mt-2">
                  <div
                    className={`${titleFontClass} tracking-[0.45em]`}
                    style={{ fontSize: `${(5.0 * mm).toFixed(1)}px`, color: book.style.typography.accentColor, fontWeight: 600 }}
                  >
                    {book.style.toc.title}
                  </div>
                  <div className="font-en-serif tracking-[0.28em] text-[#999] mt-1" style={{ fontSize: `${fTiny}px` }}>
                    {book.style.toc.subtitle}
                  </div>
                </div>
                <div className="space-y-3 font-serif-sc text-[#222]" style={{ fontSize: `${fItem}px` }}>
                  {chapterStarts.filter((c) => !c.hideInToc).map((c, idx) => (
                    <div key={c.chapterId} className="flex items-baseline gap-2">
                      <span>
                        {!book.meta.hideChapterNumber ? `${CN_NUMS[idx + 1] ?? idx + 1}　` : ''}{c.title}
                        {book.isAnthology && c.author && <span className="text-[#888] ml-1.5 text-[0.82em]">({c.author})</span>}
                      </span>
                      <span className="flex-1 border-b border-dotted border-[#ccc]" />
                      <span className="font-mono text-[#777]" style={{ fontSize: `${fTiny}px` }}>
                        {c.pageNumber}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="text-center text-[#aaa] font-serif-sc" style={{ fontSize: `${fTiny}px` }}>
                页码随正文增删自动重算
              </div>
            </div>
          )}
        </div>
        {renderDecorNodes(2, 'front-toc')}
        {renderGuides(true)}
      </>
    );
  };

  const views = pageViews(book.style.toc, grid.foldPanels, singlePage);
  const totalSpreads = views.viewCount(pages.length);
  const safeSpread = Math.min(spread, totalSpreads - 1);
  usePageTurn({ container: bookContainerRef, left: leftPageRef, right: rightPageRef }, pageTurnSignal, safeSpread, book.style, singlePage);
  const totalPhysicalPages = views.frontPages + pages.length;
  const showingToc = !views.twoPageBook && safeSpread < views.frontViews;
  const singleBlank = singlePage && showingToc && safeSpread === 1;
  const leftPageNum = views.twoPageBook ? (safeSpread === 0 ? null : safeSpread * 2) : null;
  const rightPageNum = views.twoPageBook ? safeSpread * 2 + 1 : null;
  const bodyIdxL = views.bodyIndex(safeSpread);
  const pageL = views.twoPageBook
    ? (leftPageNum !== null && leftPageNum > views.frontPages ? (pages[leftPageNum - views.frontPages - 1] ?? null) : null)
    : showingToc ? null : (pages[bodyIdxL] ?? null);
  const pageR = views.twoPageBook
    ? (rightPageNum !== null && rightPageNum > views.frontPages ? (pages[rightPageNum - views.frontPages - 1] ?? null) : null)
    : showingToc ? null : (pages[bodyIdxL + 1] ?? null);

  const renderSpreadSlot = (pageNum: number | null, isRight: boolean) => {
    if (pageNum === null) {
      return (
        <div
          className="page-inner relative z-10 h-full flex items-center justify-center tracking-[0.25em] text-[#d2cdc4] font-serif-sc select-none"
          style={{ fontSize: `${+(7.2 * 0.352778 * mm).toFixed(2)}px` }}
        >
          封二
        </div>
      );
    }
    if (pageNum > totalPhysicalPages) return null;
    if (pageNum === 1 && book.style.toc.enabled && !grid.isFold) {
      return renderTocPage();
    }
    if (pageNum === 2 && book.style.toc.enabled && book.style.toc.versoBlank && !grid.isFold) {
      if (book.colophon?.enabled && book.colophon.placement === 'toc-verso') {
        return renderColophonPage(false, 2, 'front-toc');
      }
      return (
        <>
          <div
            className="page-inner relative z-10 h-full flex items-center justify-center tracking-[0.25em] text-[#bcb7ae] font-serif-sc"
            style={{ fontSize: `${+(7.6 * 0.352778 * mm).toFixed(2)}px` }}
          >
            留白页
          </div>
          {renderDecorNodes(1, 'front-toc')}
          {renderGuides(false)}
        </>
      );
    }
    const bodyPage = pages[pageNum - views.frontPages - 1] ?? null;
    return renderBodyPage(bodyPage, isRight);
  };

  const foldSide = grid.isFold ? computeFoldSideLayout(book.style, safeSpread) : null;
  const pageAspect = `${grid.sheetWidthMm} / ${grid.sheetHeightMm}`;

  useEffect(() => {
    document.documentElement.style.setProperty('--book-caret', book.style.typography.accentColor);
  }, [book.style.typography.accentColor]);

  return (
    <div ref={spreadViewRef} className="w-full max-w-[920px] flex flex-col items-center gap-3.5">
      {mode === 'text' && selectionPopover && (
        <div
          role="toolbar"
          aria-label="正文格式"
          style={{ left: `${selectionPopover.x}px`, top: `${selectionPopover.y}px` }}
          className="fixed z-40 -translate-x-1/2 -translate-y-full flex items-center gap-0.5 rounded-lg bg-stone-900/95 text-white px-1.5 py-1 shadow-xl text-xs backdrop-blur-xs"
        >
          {wholeSelected && (() => {
            const len = (effectiveBlocksMap[wholeSelected.chapterId] ?? []).find(b => b.id === wholeSelected.blockId)?.raw.length ?? 0;
            return (
              <span className="px-2 py-0.5 text-[11px] text-sky-300 border-r border-stone-700 mr-0.5 whitespace-nowrap">
                整段 {len} 字
              </span>
            );
          })()}
          {([['加粗', '**'], ['斜体', '*'], ['高亮', '=='], ['删除线', '~~']] as const).map(([label, mark]) => (
            <button
              key={mark}
              type="button"
              className="rounded px-2.5 py-1 hover:bg-stone-700 transition-colors whitespace-nowrap"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                applyFormat(mark);
                setSelectionPopover(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {/* 隐藏离屏分页测量盒 */}
      <div
        ref={measureRef}
        aria-hidden="true"
        style={{ position: 'fixed', left: '-99999px', top: 0, visibility: 'hidden', pointerEvents: 'none' }}
      />

      <div className="w-full flex items-center justify-center gap-2.5">
        <button
          onClick={() => onSpreadChange(safeSpread - 1, 'pointer')}
          disabled={safeSpread <= 0}
          aria-label="向左翻页"
          className="w-8 h-8 rounded-full border border-stone-200/80 bg-white/75 text-stone-500 hover:bg-white hover:text-stone-900 disabled:opacity-25 disabled:cursor-not-allowed flex items-center justify-center shrink-0 transition-colors text-base"
        >
          ‹
        </button>

        {grid.isFold && foldSide ? (
          /* 同人无料折页展开视图：背景与装饰图铺在整张展开大纸层，跨全部折面无缝衔接，与 Typst PDF 一致 */
          <div
            ref={bookContainerRef}
            className="flex-1 grid book-spread rounded-[2px] relative overflow-hidden"
            style={{
              gridTemplateColumns: `${grid.bleedMm}fr ${foldSide.panels.map((p) => `minmax(0, ${p.widthMm}fr)`).join(' ')} ${grid.bleedMm}fr`,
              background: book.style.paper.paperBgPreview,
            }}
          >
            {foldSide.panels.map((panel, pIdx) => {
              const pg = pages[bodyIdxL + pIdx] ?? null;
              const isOddPanel = pIdx % 2 === 1;
              const panelAspect = `${panel.widthMm} / ${grid.sheetHeightMm}`;
              return (
                <div
                  key={pIdx}
                  className="page-sheet relative z-10"
                  style={{
                    aspectRatio: panelAspect,
                    gridColumn: pIdx + 2,
                    background: 'transparent',
                    boxShadow: isOddPanel ? 'inset 0 0 24px rgba(0,0,0,0.035)' : undefined,
                  }}
                >
                  {renderBodyPage(pg, true, true)}
                  {pIdx > 0 && <div aria-hidden="true" className="absolute inset-y-0 left-0 border-l border-dashed border-stone-400/60 pointer-events-none" />}
                  <span className="absolute top-1 right-1 text-[8px] font-mono text-amber-900/80 bg-amber-50/90 border border-amber-200/70 px-1 py-0.5 rounded-xs pointer-events-none z-30">
                    {panel.label} · {panel.widthMm}mm
                  </span>
                  {pIdx > 0 && showGuides && (
                    <span className="absolute top-1 left-1 text-[8px] font-mono text-amber-700 bg-amber-50/95 px-1 rounded-xs pointer-events-none z-30">
                      折痕 {pIdx}
                    </span>
                  )}
                </div>
              );
            })}
            {renderDecorNodes(
              safeSpread + 1,
              foldSide.isFront ? 'chapter-opener' : 'body-even',
              pages[bodyIdxL]?.chapterId,
              pages[bodyIdxL]?.chapterTags,
            )}
          </div>
        ) : (
          <div
            ref={bookContainerRef}
            data-binding={book.style.paper.binding}
            style={{
              maxWidth: singlePage
                ? `min(540px, calc((100dvh - 180px) * ${(grid.sheetWidthMm / grid.sheetHeightMm).toFixed(4)}))`
                : `min(920px, calc((100dvh - 180px) * ${((2 * grid.sheetWidthMm) / grid.sheetHeightMm).toFixed(4)}))`,
            }}
            className={
              singlePage
                ? 'w-full book-spread rounded-[2px] single-mode'
                : 'flex-1 grid grid-cols-1 md:grid-cols-2 book-spread rounded-[2px]'
            }
          >
            <div
              ref={leftPageRef}
              className={`page-sheet page-left ${singlePage ? 'hidden' : ''}`}
              style={{
                aspectRatio: pageAspect,
                background: views.twoPageBook && leftPageNum === null ? '#efede8' : book.style.paper.paperBgPreview,
              }}
            >
              {singlePage ? null : views.twoPageBook ? renderSpreadSlot(leftPageNum, false) : renderBodyPage(pageL, false)}
            </div>

            <div
              ref={rightPageRef}
              className="page-sheet page-right"
              style={{ aspectRatio: pageAspect, background: book.style.paper.paperBgPreview }}
            >
              {views.twoPageBook ? (
                renderSpreadSlot(rightPageNum, true)
              ) : singleBlank ? (
                book.colophon?.enabled && book.colophon.placement === 'toc-verso' ? (
                  renderColophonPage(false, 2, 'front-toc')
                ) : (
                  <div className="grid h-full place-items-center text-stone-400">留白页</div>
                )
              ) : showingToc ? renderTocPage() : singlePage
                ? renderBodyPage(pageL, (pageL?.pageNumber ?? 1) % 2 === 1) : renderBodyPage(pageR, true)}
            </div>
          </div>
        )}

        <button
          onClick={() => onSpreadChange(safeSpread + 1, 'pointer')}
          disabled={safeSpread >= totalSpreads - 1}
          aria-label="向右翻页"
          className="w-8 h-8 rounded-full border border-stone-200/80 bg-white/75 text-stone-500 hover:bg-white hover:text-stone-900 disabled:opacity-25 disabled:cursor-not-allowed flex items-center justify-center shrink-0 transition-colors text-base"
        >
          ›
        </button>
      </div>

      {/* 可拖动快速跳转进度条与实时规格（一拖直达任意页，首尾查阅更顺手） */}
      <div className="flex flex-wrap items-center justify-center gap-2.5 text-[11px] text-stone-500">
        <div className="flex items-center gap-2">
          <input
            type="range"
            aria-label="拖动快速翻页"
            min={0}
            max={Math.max(0, totalSpreads - 1)}
            step={1}
            value={safeSpread}
            disabled={totalSpreads <= 1}
            onChange={(e) => onSpreadChange(Number(e.target.value), 'pointer')}
            className="w-28 sm:w-36 studio-range cursor-pointer disabled:opacity-40"
          />
          <span className="font-mono text-stone-600 tabular-nums">
            {safeSpread + 1} / {Math.max(1, totalSpreads)}
          </span>
        </div>
        <span className="text-stone-300">|</span>
        <span className="font-mono text-stone-800">
          {grid.isFold && foldSide
            ? `${foldSide.sideLabel} · 第 ${safeSpread + 1} 面`
            : views.twoPageBook
              ? (() => {
                  const hasL = leftPageNum !== null && leftPageNum <= totalPhysicalPages;
                  const hasR = rightPageNum !== null && rightPageNum <= totalPhysicalPages;
                  const range = hasL && hasR ? `第 ${leftPageNum}–${rightPageNum} 页` : hasL ? `第 ${leftPageNum} 页` : `第 ${rightPageNum} 页`;
                  const label = pageL?.chapterTitle || pageR?.chapterTitle || (leftPageNum === 2 && book.colophon?.enabled && book.colophon.placement === 'toc-verso' ? '刊本信息' : '目录');
                  return `${range} · ${label}`;
                })()
              : showingToc
                ? singleBlank ? (book.colophon?.enabled && book.colophon.placement === 'toc-verso' ? '第 2 页 · 刊本信息' : '第 2 页 · 留白') : '第 1 页 · 目录'
                : `第 ${pageL?.pageNumber ?? '—'}${!singlePage && pageR ? '–' + pageR.pageNumber : ''} 页 · ${pageL?.chapterTitle ?? ''}`}
        </span>
        <span className="text-stone-300">·</span>
        <span>
          {grid.isFold
            ? `单折 ${grid.trimWidthMm}×${grid.trimHeightMm}mm`
            : `${grid.trimWidthMm}×${grid.trimHeightMm}mm (+${grid.bleedMm}mm出血)`}
          {' '}· {grid.columns === 2 ? '双栏' : '单栏'}版心 {grid.typeBoxWidthMm}mm · 约 {grid.charsPerLine} 字/行 · 共 {totalPhysicalPages} 页
        </span>
      </div>
    </div>
  );
}
