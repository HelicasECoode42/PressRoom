import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { calculateGridMetrics } from '../core/grid/gridCalculator';
import { BUILTIN_FONTS, matchesPageScope } from '../core/style/presets';
import type {
  BookProject,
  CanvasEditMode,
  ContentBlock,
  DecorationLayer,
  FontDescriptor,
  PageMasterClass,
} from '../core/schema/types';
import { EASE_OUT, getMotionDuration, prefersReducedMotion } from './motion';

export interface PaginatedChapterStart {
  chapterId: string;
  number: string;
  title: string;
  author?: string;
  pageNumber: number;
}

interface PaginatedItem {
  chapterId: string;
  blockId: string;
  type: 'chapter-header' | 'section' | 'scene-break' | 'paragraph' | 'letter';
  raw: string;
  number?: string;
  title?: string;
  author?: string;
  isContinuation?: boolean;
  sliceStart: number;
  sliceEnd: number;
}

interface PaginatedPage {
  pageNumber: number;
  chapterId: string;
  chapterTitle: string;
  chapterTags: string[];
  isChapterStart: boolean;
  hasFootnote: boolean;
  masterClass: PageMasterClass;
  items: PaginatedItem[];
  usedH: number;
}

export interface BlockLocation {
  chapterId: string;
  pageNumber: number;
  spreadIndex: number;
}

interface Props {
  book: BookProject;
  blocksMap: Record<string, ContentBlock[]>;
  allFonts: FontDescriptor[];
  mode: CanvasEditMode;
  showGuides: boolean;
  singlePage: boolean;
  spread: number;
  pageTurnSignal: { dir: number; trigger: 'pointer' | 'keyboard'; seq: number };
  highlightBlockSignal: { blockId: string; seq: number } | null;
  activeDecorId: string | null;
  decorUploadUrls: Record<string, string>;
  onSpreadChange: (nextSpread: number, trigger?: 'pointer' | 'keyboard') => void;
  onPaginationComputed: (info: {
    totalPhysicalPages: number;
    totalSpreads: number;
    chapterStarts: PaginatedChapterStart[];
    blockLocations: Record<string, BlockLocation>;
  }) => void;
  onUpdateChapterBlocks: (chapterId: string, blocks: ContentBlock[]) => void;
  onUpdateSpacing: (kind: 'para' | 'break', valuePt: number) => void;
  onSelectDecor: (layerId: string) => void;
  onUpdateDecorPos: (layerId: string, xPct: number, yPct: number) => void;
  onUpdateDecorSize: (layerId: string, sizeMm: number) => void;
  onToast: (msg: string) => void;
}

const CN_NUMS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function getFontCssClass(fontId: string, allFonts: FontDescriptor[]): string {
  return allFonts.find((f) => f.id === fontId)?.cssClass ?? BUILTIN_FONTS[0].cssClass;
}

function isDecorUnsafe(layer: DecorationLayer): boolean {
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
  onToast,
}: Props) {
  const spreadViewRef = useRef<HTMLDivElement | null>(null);
  const bookContainerRef = useRef<HTMLDivElement | null>(null);
  const leftPageRef = useRef<HTMLDivElement | null>(null);
  const rightPageRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const lastSnapRef = useRef<{ leftHtml: string; rightHtml: string }>({ leftHtml: '', rightHtml: '' });
  const flipAnimRef = useRef<Animation | null>(null);
  const activeLeafRef = useRef<HTMLDivElement | null>(null);

  const [measuredPageW, setMeasuredPageW] = useState(390);
  const [pages, setPages] = useState<PaginatedPage[]>([]);
  const [chapterStarts, setChapterStarts] = useState<PaginatedChapterStart[]>([]);
  const [liveDragParaGap, setLiveDragParaGap] = useState<number | null>(null);
  const [liveDragBreakGap, setLiveDragBreakGap] = useState<number | null>(null);
  const [liveResizeBadge, setLiveResizeBadge] = useState<{ layerId: string; sizeMm: number } | null>(null);

  const suppressBlurRef = useRef(false);
  const pendingFocusRef = useRef<{ chapterId: string; blockId: string; offset: number } | null>(null);
  const oldBlockTopsRef = useRef<Map<string, number> | null>(null);
  const newBlockIdRef = useRef<string | null>(null);
  const prevSingleRef = useRef(singlePage);
  const prevRightRectRef = useRef<DOMRect | null>(null);

  const grid = calculateGridMetrics(book.style);
  const mm = measuredPageW / grid.sheetWidthMm;

  const effectiveParaGap = liveDragParaGap ?? book.style.typography.paragraphGapPt;
  const effectiveBreakGap = liveDragBreakGap ?? book.style.typography.sceneBreakGapPt;

  const formatInlineCollapsed = useCallback(
    (raw: string, bodyPx: number) => {
      const r = book.style.roles;
      const fnMark = book.style.headerFooter.footnoteStyle === 'circled' ? '①' : '[1]';
      const strongClass = getFontCssClass(r.bodyStrong.fontId, allFonts);
      let html = escapeHtml(raw);
      html = html.replace(
        /\*\*(.+?)\*\*/g,
        `<strong class="${strongClass}" style="font-weight:${r.bodyStrong.fontWeight};color:${r.bodyStrong.color}">$1</strong>`,
      );
      html = html.replace(
        /\[\^1\]/g,
        `<sup style="font-size:${(bodyPx * 0.72).toFixed(1)}px;color:${book.style.typography.accentColor}">${fnMark}</sup>`,
      );
      return html;
    },
    [allFonts, book.style.headerFooter.footnoteStyle, book.style.roles, book.style.typography.accentColor],
  );

  // 监测真实渲染页宽 -> 保持 1:1 物理开本比例
  useEffect(() => {
    const target = singlePage ? rightPageRef.current : leftPageRef.current;
    if (!target) return;
    const measure = () => {
      const w = target.getBoundingClientRect().width;
      if (w > 120) setMeasuredPageW(w);
    };
    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(target);
    return () => ro.disconnect();
  }, [singlePage]);

  // 连续跨页分页引擎（缩小字号、收紧间距、删改文字后，后页自动往前补满！）
  useEffect(() => {
    const stage = measureRef.current;
    if (!stage) return;

    const r = book.style.roles;
    const boxW = +(grid.typeBoxWidthMm * mm).toFixed(2);
    const boxH = +(grid.typeBoxHeightMm * mm).toFixed(2);
    const bodyPx = +(r.body.fontSizePt * 0.352778 * mm).toFixed(2);
    const paraGapPx = +(book.style.typography.paragraphGapPt * 0.352778 * mm).toFixed(1);
    const gapPx = +(book.style.typography.sceneBreakGapPt * 0.352778 * mm).toFixed(1);
    const chNumPx = +(r.chapterNum.fontSizePt * 0.352778 * mm).toFixed(2);
    const chTitlePx = +(r.chapterTitle.fontSizePt * 0.352778 * mm).toFixed(2);
    const chAuthorPx = +(r.chapterAuthor.fontSizePt * 0.352778 * mm).toFixed(2);
    const secNumPx = +(r.sectionNum.fontSizePt * 0.352778 * mm).toFixed(2);
    const secTitlePx = +(r.sectionTitle.fontSizePt * 0.352778 * mm).toFixed(2);

    const bodyFontClass = getFontCssClass(r.body.fontId, allFonts);
    const titleFontClass = getFontCssClass(r.chapterTitle.fontId, allFonts);

    stage.style.width = `${boxW}px`;

    const measureHtml = (html: string) => {
      stage.innerHTML = html;
      return stage.firstElementChild ? stage.firstElementChild.getBoundingClientRect().height : 0;
    };

    const nextPages: PaginatedPage[] = [];
    const nextStarts: PaginatedChapterStart[] = [];
    let curPage: PaginatedPage | null = null;
    const fnReservePx = book.style.headerFooter.showFootnote ? +(15 * mm).toFixed(1) : 0;
    const startOffsetPage = book.style.toc.enabled ? (book.style.toc.versoBlank ? 3 : 2) : 1;

    const openPage = (
      chId: string,
      chTitle: string,
      chTags: string[],
      chKind: string,
      isChapterStart: boolean,
    ) => {
      if (curPage) nextPages.push(curPage);
      const pageNumber = startOffsetPage + nextPages.length;
      const masterClass: PageMasterClass = isChapterStart
        ? chKind === 'afterword'
          ? 'back-matter'
          : chKind === 'interlude'
            ? 'special-page'
            : 'chapter-opener'
        : chKind === 'afterword'
          ? 'back-matter'
          : pageNumber % 2 === 1
            ? 'body-odd'
            : 'body-even';

      curPage = {
        pageNumber,
        chapterId: chId,
        chapterTitle: chTitle,
        chapterTags: chTags,
        isChapterStart,
        hasFootnote: false,
        masterClass,
        items: [],
        usedH: 0,
      };
    };

    for (const chId of book.chapterOrder) {
      const ch = book.chapters[chId];
      if (!ch) continue;
      const chBlocks = blocksMap[chId] ?? [];

      openPage(chId, ch.title, ch.tags, ch.kind, true);
      const cp = curPage!;
      nextStarts.push({
        chapterId: chId,
        number: ch.number ?? '',
        title: ch.title,
        author: ch.author,
        pageNumber: cp.pageNumber,
      });

      const headerH = measureHtml(
        `<div style="padding-bottom:${(5.5 * mm).toFixed(1)}px">
          ${ch.number ? `<div style="font-size:${chNumPx}px">${escapeHtml(ch.number)}</div>` : ''}
          <div class="${titleFontClass}" style="font-size:${chTitlePx}px;font-weight:${r.chapterTitle.fontWeight}">${escapeHtml(ch.title)}</div>
          ${book.isAnthology && ch.author ? `<div style="font-size:${chAuthorPx}px;margin-top:3px">文 / ${escapeHtml(ch.author)}</div>` : ''}
        </div>`,
      );
      cp.items.push({
        chapterId: chId,
        blockId: `ch-hdr-${chId}`,
        type: 'chapter-header',
        raw: ch.title,
        number: ch.number,
        title: ch.title,
        author: ch.author,
        sliceStart: 0,
        sliceEnd: ch.title.length,
      });
      cp.usedH += headerH;

      for (const blk of chBlocks) {
        const activeP = curPage!;
        const prevItem = activeP.items[activeP.items.length - 1];
        const gapBefore = prevItem && prevItem.type === 'paragraph' && blk.type === 'paragraph' ? paraGapPx : 0;

        if (blk.type === 'scene-break') {
          const h = measureHtml(
            `<div style="padding:${gapPx}px 0;text-align:center;font-size:${secTitlePx}px">${escapeHtml(book.style.typography.sceneBreakSymbol || ' ')}</div>`,
          );
          if (activeP.usedH + h > boxH) openPage(chId, ch.title, ch.tags, ch.kind, false);
          curPage!.items.push({
            chapterId: chId,
            blockId: blk.id,
            type: 'scene-break',
            raw: '',
            sliceStart: 0,
            sliceEnd: 0,
          });
          curPage!.usedH += h;
          continue;
        }

        if (blk.type === 'section') {
          const secTopPx = activeP.items.length > 0 ? +(18 * 0.352778 * mm).toFixed(1) : 0;
          const secBotPx = +(8.5 * 0.352778 * mm).toFixed(1);
          const h = measureHtml(
            `<div style="padding-top:${secTopPx}px;padding-bottom:${secBotPx}px"><span style="font-size:${secNumPx}px">${escapeHtml(blk.number ?? '')}</span> <span style="font-size:${secTitlePx}px">${escapeHtml(blk.title ?? blk.raw)}</span></div>`,
          );
          if (activeP.usedH + h > boxH) {
            openPage(chId, ch.title, ch.tags, ch.kind, false);
            const freshH = measureHtml(
              `<div style="padding-bottom:${secBotPx}px"><span style="font-size:${secNumPx}px">${escapeHtml(blk.number ?? '')}</span> <span style="font-size:${secTitlePx}px">${escapeHtml(blk.title ?? blk.raw)}</span></div>`,
            );
            curPage!.items.push({
              chapterId: chId,
              blockId: blk.id,
              type: 'section',
              raw: blk.raw,
              number: blk.number,
              title: blk.title,
              sliceStart: 0,
              sliceEnd: blk.raw.length,
            });
            curPage!.usedH += freshH;
            continue;
          }
          curPage!.items.push({
            chapterId: chId,
            blockId: blk.id,
            type: 'section',
            raw: blk.raw,
            number: blk.number,
            title: blk.title,
            sliceStart: 0,
            sliceEnd: blk.raw.length,
          });
          curPage!.usedH += h;
          continue;
        }

        // 正文或引文段落（支持跨页自动拆行流动！）
        const rawText = blk.raw;
        const measurePara = (txt: string, isCont: boolean) =>
          measureHtml(
            `<p class="prose-cn ${bodyFontClass}" style="font-size:${bodyPx}px;line-height:${book.style.typography.leadingRatio};text-indent:${isCont ? 0 : book.style.typography.firstLineIndentEm}em;font-weight:${r.body.fontWeight}">${formatInlineCollapsed(txt, bodyPx) || '&nbsp;'}</p>`,
          );

        const fullH = measurePara(rawText, false);
        const fnAdd = rawText.includes('[^1]') && !activeP.hasFootnote ? fnReservePx : 0;

        if (activeP.usedH + gapBefore + fullH + fnAdd <= boxH) {
          if (rawText.includes('[^1]')) activeP.hasFootnote = true;
          activeP.items.push({
            chapterId: chId,
            blockId: blk.id,
            type: 'paragraph',
            raw: rawText,
            isContinuation: false,
            sliceStart: 0,
            sliceEnd: rawText.length,
          });
          activeP.usedH += gapBefore + fullH;
        } else {
          let rem = rawText;
          let offset = 0;
          let isCont = false;
          while (rem.length > 0) {
            const pg = curPage!;
            const prevIsPara = pg.items.length > 0 && pg.items[pg.items.length - 1].type === 'paragraph';
            const avail =
              boxH -
              pg.usedH -
              (prevIsPara ? paraGapPx : 0) -
              (rem.includes('[^1]') && !pg.hasFootnote ? fnReservePx : 0);
            const oneLineH = bodyPx * book.style.typography.leadingRatio;
            if (avail < oneLineH * 1.15) {
              openPage(chId, ch.title, ch.tags, ch.kind, false);
              continue;
            }
            const remH = measurePara(rem, isCont);
            if (remH <= avail) {
              if (rem.includes('[^1]')) pg.hasFootnote = true;
              pg.items.push({
                chapterId: chId,
                blockId: blk.id,
                type: 'paragraph',
                raw: rem,
                isContinuation: isCont,
                sliceStart: offset,
                sliceEnd: offset + rem.length,
              });
              pg.usedH += remH + (prevIsPara ? paraGapPx : 0);
              break;
            }
            let lo = 1;
            let hi = rem.length;
            let best = 1;
            while (lo <= hi) {
              const mid = (lo + hi) >> 1;
              if (measurePara(rem.slice(0, mid), isCont) <= avail) {
                best = mid;
                lo = mid + 1;
              } else {
                hi = mid - 1;
              }
            }
            while (best > 1 && /(\*|\[\^|\[\^1|\[)$/.test(rem.slice(0, best))) best--;
            const chunk = rem.slice(0, best);
            if (chunk.includes('[^1]')) pg.hasFootnote = true;
            pg.items.push({
              chapterId: chId,
              blockId: blk.id,
              type: 'paragraph',
              raw: chunk,
              isContinuation: isCont,
              sliceStart: offset,
              sliceEnd: offset + best,
            });
            offset += best;
            rem = rem.slice(best);
            isCont = true;
            if (rem.length > 0) openPage(chId, ch.title, ch.tags, ch.kind, false);
          }
        }
      }
    }

    if (curPage) nextPages.push(curPage);
    stage.innerHTML = '';

    const frontCount = book.style.toc.enabled ? (book.style.toc.versoBlank ? 2 : 1) : 0;
    const totalPhysicalPages = frontCount + nextPages.length;
    const totalSpreads = Math.max(1, (frontCount > 0 ? 1 : 0) + Math.ceil(nextPages.length / 2));

    const blockLocations: Record<string, BlockLocation> = {};
    nextPages.forEach((pg, pgIdx) => {
      const spreadIdx = (frontCount > 0 ? 1 : 0) + Math.floor(pgIdx / 2);
      for (const it of pg.items) {
        if (!blockLocations[it.blockId]) {
          blockLocations[it.blockId] = {
            chapterId: it.chapterId,
            pageNumber: pg.pageNumber,
            spreadIndex: spreadIdx,
          };
        }
      }
    });

    setPages(nextPages);
    setChapterStarts(nextStarts);
    onPaginationComputed({ totalPhysicalPages, totalSpreads, chapterStarts: nextStarts, blockLocations });
  }, [allFonts, blocksMap, book, formatInlineCollapsed, grid.typeBoxHeightMm, grid.typeBoxWidthMm, mm, onPaginationComputed]);

  // 真实 3D 物理纸页翻动动画（绕中缝折痕 rotateY 180° + 纸面正反双面 + 实时折光投影，可中途打断）
  useLayoutEffect(() => {
    const container = bookContainerRef.current;
    const leftEl = leftPageRef.current;
    const rightEl = rightPageRef.current;
    const prevSnap = lastSnapRef.current;

    const cleanupLeaf = () => {
      if (flipAnimRef.current) {
        flipAnimRef.current.cancel();
        flipAnimRef.current = null;
      }
      if (activeLeafRef.current) {
        activeLeafRef.current.remove();
        activeLeafRef.current = null;
      }
    };

    if (pageTurnSignal.dir && pageTurnSignal.seq > 0 && container && leftEl && rightEl) {
      cleanupLeaf();
      const dur = getMotionDuration(560, pageTurnSignal.trigger);
      const reduced = prefersReducedMotion();

      if (reduced) {
        const fadeKf = [{ opacity: 0.2 }, { opacity: 1 }];
        leftEl.animate(fadeKf, { duration: 150, easing: 'ease-out' });
        rightEl.animate(fadeKf, { duration: 150, easing: 'ease-out' });
      } else if (singlePage) {
        const dir = pageTurnSignal.dir;
        rightEl.style.transformOrigin = dir > 0 ? 'left center' : 'right center';
        const anim = rightEl.animate(
          [
            { transform: `rotateY(${dir > 0 ? 28 : -28}deg)`, opacity: 0.55 },
            { transform: 'rotateY(0deg)', opacity: 1 },
          ],
          { duration: getMotionDuration(380, pageTurnSignal.trigger), easing: EASE_OUT },
        );
        anim.onfinish = () => {
          rightEl.style.transformOrigin = '';
        };
      } else if (prevSnap.leftHtml || prevSnap.rightHtml) {
        const forward = pageTurnSignal.dir > 0;
        const bg = book.style.paper.paperBgPreview || '#fdfcf9';
        const leaf = document.createElement('div');
        leaf.className = 'page-turn-leaf';
        leaf.style.left = forward ? '50%' : '0';
        leaf.style.transformOrigin = forward ? 'left center' : 'right center';

        const front = document.createElement('div');
        front.className = 'page-turn-face';
        front.style.background = bg;
        front.innerHTML = forward ? prevSnap.rightHtml : prevSnap.leftHtml;

        const back = document.createElement('div');
        back.className = 'page-turn-face page-turn-face-back';
        back.style.background = bg;
        back.innerHTML = forward ? leftEl.innerHTML : rightEl.innerHTML;

        const sheenFront = document.createElement('div');
        sheenFront.style.cssText =
          'position:absolute;inset:0;pointer-events:none;background:linear-gradient(to right, rgba(0,0,0,0.14), rgba(255,255,255,0.08) 38%, transparent 72%);';
        front.appendChild(sheenFront);

        const sheenBack = document.createElement('div');
        sheenBack.style.cssText =
          'position:absolute;inset:0;pointer-events:none;background:linear-gradient(to left, rgba(0,0,0,0.14), rgba(255,255,255,0.08) 38%, transparent 72%);';
        back.appendChild(sheenBack);

        leaf.appendChild(front);
        leaf.appendChild(back);
        container.appendChild(leaf);
        activeLeafRef.current = leaf;

        // 翻页落地一侧先保持原页，待纸页翻到 50% 后自然显露新页
        const incomingEl = forward ? leftEl : rightEl;
        const incomingAnim = incomingEl.animate(
          [
            { opacity: 0.15, offset: 0 },
            { opacity: 0.15, offset: 0.48 },
            { opacity: 1, offset: 0.56 },
            { opacity: 1, offset: 1 },
          ],
          { duration: dur, easing: 'linear' },
        );

        const anim = leaf.animate(
          forward
            ? [
                { transform: 'rotateY(0deg)' },
                { transform: 'rotateY(-90deg)', offset: 0.48 },
                { transform: 'rotateY(-180deg)' },
              ]
            : [
                { transform: 'rotateY(0deg)' },
                { transform: 'rotateY(90deg)', offset: 0.48 },
                { transform: 'rotateY(180deg)' },
              ],
          { duration: dur, easing: 'cubic-bezier(0.28, 0.72, 0.22, 1)' },
        );
        flipAnimRef.current = anim;
        anim.onfinish = () => {
          incomingAnim.cancel();
          cleanupLeaf();
        };
        anim.oncancel = () => {
          incomingAnim.cancel();
          leaf.remove();
        };
      }
    }

    // 拍下本帧稳定状态供下一次翻页作翻出面使用
    if (leftEl && rightEl) {
      lastSnapRef.current = {
        leftHtml: leftEl.innerHTML,
        rightHtml: rightEl.innerHTML,
      };
    }

    return () => {
      cleanupLeaf();
    };
  }, [pageTurnSignal, spread, pages, singlePage, book.style.paper.paperBgPreview]);

  // 审稿问题点击回跳：定位并高亮闪烁对应段落
  useEffect(() => {
    if (!highlightBlockSignal) return;
    const raf = requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(`.block-editable[data-bid="${highlightBlockSignal.blockId}"]`);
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
    if (prevSingleRef.current !== singlePage && rightEl && prevRightRectRef.current) {
      const first = prevRightRectRef.current;
      const last = rightEl.getBoundingClientRect();
      const dur = getMotionDuration(450, 'pointer');
      if (!prefersReducedMotion() && first.width > 0 && last.width > 0) {
        const dx = first.left + first.width / 2 - (last.left + last.width / 2);
        const dy = first.top + first.height / 2 - (last.top + last.height / 2);
        const sx = first.width / last.width;
        const sy = first.height / last.height;
        rightEl.style.zIndex = '20';
        const anim = rightEl.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
            { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
          ],
          { duration: dur, easing: EASE_OUT },
        );
        anim.onfinish = () => {
          rightEl.style.zIndex = '';
        };
        if (!singlePage && leftEl) {
          leftEl.animate(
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
    if (rightEl) prevRightRectRef.current = rightEl.getBoundingClientRect();
  }, [singlePage]);

  // Enter / Backspace 后的相邻段落 FLIP 平滑让位 + 精准光标还原
  useLayoutEffect(() => {
    if (oldBlockTopsRef.current && !prefersReducedMotion()) {
      const oldTops = oldBlockTopsRef.current;
      const newBid = newBlockIdRef.current;
      const dur = getMotionDuration(260, 'keyboard');
      document.querySelectorAll<HTMLElement>('.block-editable[data-bid]').forEach((node) => {
        const key = `${node.dataset.bid}:${node.dataset.sliceStart}`;
        if (newBid && node.dataset.bid === newBid) {
          node.animate(
            [
              { opacity: 0.25, transform: 'translate3d(0, -4px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: dur, easing: EASE_OUT },
          );
        } else if (oldTops.has(key)) {
          const dy = oldTops.get(key)! - node.getBoundingClientRect().top;
          if (Math.abs(dy) > 1 && Math.abs(dy) < 260) {
            node.animate(
              [{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
              { duration: dur, easing: EASE_OUT },
            );
          }
        }
      });
      oldBlockTopsRef.current = null;
      newBlockIdRef.current = null;
    }

    if (pendingFocusRef.current) {
      const { blockId, offset } = pendingFocusRef.current;
      pendingFocusRef.current = null;
      const targetEl = document.querySelector<HTMLElement>(`.block-editable[data-bid="${blockId}"]`);
      if (targetEl) {
        targetEl.focus({ preventScroll: true });
        const textNode = targetEl.firstChild;
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          if (textNode && textNode.nodeType === Node.TEXT_NODE) {
            const safePos = Math.max(0, Math.min(offset, (textNode.textContent ?? '').length));
            range.setStart(textNode, safePos);
            range.collapse(true);
          } else {
            range.selectNodeContents(targetEl);
            range.collapse(true);
          }
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      suppressBlurRef.current = false;
    } else if (suppressBlurRef.current) {
      suppressBlurRef.current = false;
    }
  }, [pages, blocksMap]);

  const snapshotVisibleBlocks = () => {
    const map = new Map<string, number>();
    document.querySelectorAll<HTMLElement>('.block-editable[data-bid]').forEach((node) => {
      map.set(`${node.dataset.bid}:${node.dataset.sliceStart}`, node.getBoundingClientRect().top);
    });
    return map;
  };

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
    const pageEl = node.closest('.page-sheet') as HTMLElement | null;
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
      curX = Math.max(0, Math.min(88, +(origX + ((ev.clientX - startX) / rc.width) * 100).toFixed(1)));
      curY = Math.max(0, Math.min(90, +(origY + ((ev.clientY - startY) / rc.height) * 100).toFixed(1)));
      node.style.left = `${curX}%`;
      node.style.top = `${curY}%`;
      node.classList.toggle('is-unsafe', curX < 5 || curX > 84 || curY < 5 || curY > 86);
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
    const mediaEl = itemEl.querySelector<HTMLElement>('[data-decor-scalable]');

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const deltaPx = (dx + dy) * 0.65;
      curMm = Math.max(8, Math.min(120, Math.round(origMm + deltaPx / mm)));
      const nextPx = +(curMm * mm).toFixed(1);
      if (mediaEl) {
        mediaEl.style.width = `${nextPx}px`;
        if (mediaEl.tagName.toLowerCase() === 'svg') {
          mediaEl.style.height = `${nextPx}px`;
        }
      }
      setLiveResizeBadge({ layerId: layer.id, sizeMm: curMm });
    };

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setLiveResizeBadge(null);
      onUpdateDecorSize(layer.id, curMm);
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
      .map((layer) => {
        const sizePx = +(layer.sizeMm * mm).toFixed(1);
        const unsafe = isDecorUnsafe(layer);
        const selected = activeDecorId === layer.id;
        const badgeMm = liveResizeBadge?.layerId === layer.id ? liveResizeBadge.sizeMm : null;
        return (
          <div
            key={`${layer.id}-p${pageNumber}`}
            onPointerDown={(e) => startDecorDrag(e, layer)}
            className={`decor-item absolute ${layer.zLayer === 'underlay' ? 'z-0' : 'z-20'} ${selected ? 'is-selected' : ''} ${unsafe ? 'is-unsafe' : ''}`}
            style={{
              left: `${layer.xPct}%`,
              top: `${layer.yPct}%`,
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
                style={{ width: `${sizePx}px`, height: 'auto', display: 'block', pointerEvents: 'none' }}
              />
            ) : layer.assetId === 'builtin:route-badge' ? (
              <div
                data-decor-scalable
                className="px-2 py-0.5 rounded-sm border font-en-serif tracking-[0.18em] flex items-center gap-1.5 bg-[#FAF9F6]/85 whitespace-nowrap"
                style={{
                  width: `${Math.max(54, sizePx * 1.4).toFixed(1)}px`,
                  fontSize: `${Math.max(8, sizePx * 0.18).toFixed(1)}px`,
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

  const renderGuides = (isRight: boolean) => {
    if (!showGuides) return null;
    const binding = book.style.paper.binding;
    const isSaddle = binding === 'saddle-stitch';
    const bleedPx = +(grid.bleedMm * mm).toFixed(2);
    const insideBleedMm = isSaddle ? 0 : grid.bleedMm;
    const insideBleedPx = +(insideBleedMm * mm).toFixed(2);

    const boxL = +((isRight ? insideBleedMm + book.style.margins.insideMm : grid.bleedMm + book.style.margins.outsideMm) * mm).toFixed(2);
    const boxR = +((isRight ? grid.bleedMm + book.style.margins.outsideMm : insideBleedMm + book.style.margins.insideMm) * mm).toFixed(2);
    const boxT = +((grid.bleedMm + book.style.margins.topMm) * mm).toFixed(2);
    const boxB = +((grid.bleedMm + book.style.margins.bottomMm) * mm).toFixed(2);

    // 装订安全订口线（相对中缝的距离）
    const safeInsidePx = +((insideBleedMm + grid.minInsideMm) * mm).toFixed(2);
    // 胶装铣背+翻阅吃口阴影宽度（约 6mm）；锁线约 3.5mm；骑马钉中缝 1.5mm
    const eatZoneMm = binding === 'perfect' ? 6 : binding === 'smyth-sewn' ? 3.5 : 1.5;
    const eatZonePx = +((insideBleedMm + eatZoneMm) * mm).toFixed(2);

    const bindingLabel =
      binding === 'perfect'
        ? `胶装安全订口 ${grid.minInsideMm}mm`
        : binding === 'smyth-sewn'
          ? `锁线安全订口 ${grid.minInsideMm}mm`
          : `骑马钉中缝安全线 ${grid.minInsideMm}mm`;

    return (
      <>
        {/* 纸张外轮廓（出血边） */}
        <div
          className="absolute inset-0 pointer-events-none z-30"
          style={{
            borderTop: '1px solid rgba(239,68,68,0.45)',
            borderBottom: '1px solid rgba(239,68,68,0.45)',
            borderLeft: isSaddle && isRight ? 'none' : '1px solid rgba(239,68,68,0.45)',
            borderRight: isSaddle && !isRight ? 'none' : '1px solid rgba(239,68,68,0.45)',
          }}
        />

        {/* 成品裁切线：骑马钉中缝不裁切，仅画天地与外切口三边 */}
        <div
          className="absolute pointer-events-none z-30"
          style={{
            top: `${bleedPx}px`,
            bottom: `${bleedPx}px`,
            left: isRight ? `${insideBleedPx}px` : `${bleedPx}px`,
            right: isRight ? `${bleedPx}px` : `${insideBleedPx}px`,
            borderTop: '1px dashed rgba(239,68,68,0.68)',
            borderBottom: '1px dashed rgba(239,68,68,0.68)',
            borderLeft: isSaddle && isRight ? 'none' : '1px dashed rgba(239,68,68,0.68)',
            borderRight: isSaddle && !isRight ? 'none' : '1px dashed rgba(239,68,68,0.68)',
          }}
        >
          <span className="absolute bottom-0.5 right-1 text-[8px] font-mono text-red-600 bg-white/85 px-1">
            {isSaddle ? `成品线(骑马钉中缝无内侧出血)` : `成品线(四周${grid.bleedMm}mm出血)`}
          </span>
        </div>

        {/* 装订吃口区（紧贴中缝，不同装订方式宽窄与工艺明显区分） */}
        <div
          className="absolute top-0 bottom-0 pointer-events-none z-30"
          style={{
            width: `${eatZonePx}px`,
            ...(isRight ? { left: 0 } : { right: 0 }),
            background:
              binding === 'perfect'
                ? 'repeating-linear-gradient(135deg, rgba(217,119,6,0.16), rgba(217,119,6,0.16) 4px, rgba(217,119,6,0.05) 4px, rgba(217,119,6,0.05) 8px)'
                : binding === 'smyth-sewn'
                  ? 'rgba(59,130,246,0.09)'
                  : 'rgba(16,185,129,0.10)',
          }}
        >
          {/* 骑马钉订书针 / 锁线针脚示意 */}
          {isSaddle && isRight && (
            <>
              <div className="absolute left-0 top-[26%] w-1.5 h-4 bg-emerald-700/80 rounded-r-xs" />
              <div className="absolute left-0 bottom-[26%] w-1.5 h-4 bg-emerald-700/80 rounded-r-xs" />
            </>
          )}
          {binding === 'smyth-sewn' && isRight && (
            <div className="absolute left-0 inset-y-8 border-l-2 border-dotted border-blue-600/70" />
          )}
        </div>

        {/* 装订最低安全订口虚线 */}
        <div
          className="absolute top-0 bottom-0 pointer-events-none z-30"
          style={{
            ...(isRight ? { left: `${safeInsidePx}px` } : { right: `${safeInsidePx}px` }),
            borderLeft: grid.insideUnsafe ? '1.5px dashed rgba(220,38,38,0.95)' : '1px dashed rgba(217,119,6,0.85)',
          }}
        >
          {isRight && (
            <span
              className={`absolute top-1 left-1 text-[8px] font-mono px-1 whitespace-nowrap rounded-xs ${
                grid.insideUnsafe ? 'bg-red-600 text-white' : 'bg-amber-50/95 text-amber-800 border border-amber-300/70'
              }`}
            >
              {bindingLabel}
            </span>
          )}
        </div>

        {/* 版心大格子 */}
        <div
          className="absolute border border-sky-500/60 pointer-events-none z-30"
          style={{ top: `${boxT}px`, bottom: `${boxB}px`, left: `${boxL}px`, right: `${boxR}px` }}
        >
          <span className="absolute bottom-0.5 left-1 text-[8px] font-mono text-sky-600 bg-white/85 px-1">
            版心大格子 ({grid.typeBoxWidthMm}×{grid.typeBoxHeightMm}mm)
          </span>
        </div>
      </>
    );
  };

  const renderBodyPage = (pageObj: PaginatedPage | null, isRight: boolean) => {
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

    const boxL = +((grid.bleedMm + (isRight ? book.style.margins.insideMm : book.style.margins.outsideMm)) * mm).toFixed(2);
    const boxR = +((grid.bleedMm + (isRight ? book.style.margins.outsideMm : book.style.margins.insideMm)) * mm).toFixed(2);
    const boxT = +((grid.bleedMm + book.style.margins.topMm) * mm).toFixed(2);
    const boxB = +((grid.bleedMm + book.style.margins.bottomMm) * mm).toFixed(2);

    if (!pageObj) {
      return (
        <div
          className="page-inner relative z-10 h-full flex items-center justify-center tracking-[0.25em] text-[#bcb7ae] font-serif-sc"
          style={{ fontSize: `${headPx}px` }}
        >
          空白尾页
        </div>
      );
    }

    const headY = +((grid.bleedMm + Math.max(7, book.style.margins.topMm - 11)) * mm).toFixed(1);
    const footY = +((grid.bleedMm + Math.max(6, book.style.margins.bottomMm - 12)) * mm).toFixed(1);
    const headerText = isRight
      ? book.style.headerFooter.headerOddMode === 'custom' && book.style.headerFooter.headerOddCustom
        ? book.style.headerFooter.headerOddCustom
        : pageObj.chapterTitle
      : book.style.headerFooter.headerEven || book.meta.title;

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
    const fnClass = getFontCssClass(r.footnote.fontId, allFonts);
    const fnMark = book.style.headerFooter.footnoteStyle === 'circled' ? '①' : '[1]';

    return (
      <>
        <div className="page-inner relative z-10 h-full">
          {book.style.headerFooter.showHeader && !pageObj.isChapterStart && (
            <div
              className="absolute font-serif-sc pb-1 truncate"
              style={{
                top: `${headY}px`,
                left: `${boxL}px`,
                right: `${boxR}px`,
                fontSize: `${headPx}px`,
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
            <div className="w-full">
              {pageObj.items.map((item, idx) => {
                const prev = idx > 0 ? pageObj.items[idx - 1] : null;
                const showParaHandle = prev && prev.type === 'paragraph' && item.type === 'paragraph';

                if (item.type === 'chapter-header') {
                  return (
                    <div
                      key={item.blockId}
                      style={{
                        marginBottom: `${(5.5 * mm).toFixed(1)}px`,
                        textAlign: r.chapterTitle.align === 'justify' ? 'left' : r.chapterTitle.align,
                      }}
                    >
                      {item.number && (
                        <div
                          className={getFontCssClass(r.chapterNum.fontId, allFonts)}
                          style={{
                            fontSize: `${chNumPx}px`,
                            color: r.chapterNum.color,
                            fontWeight: r.chapterNum.fontWeight,
                            letterSpacing: '0.24em',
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
                          letterSpacing: '0.12em',
                        }}
                      >
                        {item.title}
                      </div>
                      {book.isAnthology && item.author && (
                        <div
                          className="mt-1"
                          style={{ fontSize: `${chAuthorPx}px`, color: r.chapterAuthor.color }}
                        >
                          文 / {item.author}
                        </div>
                      )}
                    </div>
                  );
                }

                if (item.type === 'section') {
                  const secTopPx = idx === 0 ? 0 : +(18 * 0.352778 * mm).toFixed(1);
                  const secBotPx = +(8.5 * 0.352778 * mm).toFixed(1);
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
                  return (
                    <div
                      key={item.blockId}
                      onPointerDown={(e) => startGapDrag(e, 'break')}
                      className="v-gap-handle text-center"
                      style={{ padding: `${gapPx}px 0` }}
                    >
                      <div className="gap-bar absolute inset-x-0 top-0 border-t border-dashed border-sky-500/80 pointer-events-none" />
                      <div className="gap-bar absolute inset-x-0 bottom-0 border-b border-dashed border-sky-500/80 pointer-events-none" />
                      <div className="gap-bar absolute right-0 top-1/2 -translate-y-1/2 text-[8px] font-mono text-sky-600 bg-white/95 px-1 rounded pointer-events-none">
                        ↕ 转场 {effectiveBreakGap}pt
                      </div>
                      {sym === '' ? (
                        <span className="inline-block opacity-40 text-[9px] font-mono text-sky-600">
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

                return (
                  <div key={`${item.blockId}-${item.sliceStart}`}>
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
                    <p
                      data-bid={item.blockId}
                      data-slice-start={item.sliceStart}
                      contentEditable={mode === 'text'}
                      suppressContentEditableWarning
                      onFocus={(e) => {
                        if (mode !== 'text') return;
                        const chBlocks = blocksMap[item.chapterId] ?? [];
                        const blk = chBlocks.find((b) => b.id === item.blockId);
                        if (blk) e.currentTarget.textContent = blk.raw.slice(item.sliceStart, item.sliceEnd);
                      }}
                      onKeyDown={(e) => {
                        if (mode !== 'text') return;
                        const chBlocks = [...(blocksMap[item.chapterId] ?? [])];
                        const bIdx = chBlocks.findIndex((b) => b.id === item.blockId);
                        if (bIdx < 0) return;

                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          const sel = window.getSelection();
                          const pos = sel && sel.rangeCount ? sel.getRangeAt(0).startOffset : (e.currentTarget.textContent ?? '').length;
                          const edited = e.currentTarget.textContent ?? '';
                          const blk = chBlocks[bIdx];
                          const fullText = blk.raw.slice(0, item.sliceStart) + edited + blk.raw.slice(item.sliceEnd);
                          const absPos = item.sliceStart + pos;
                          const before = fullText.slice(0, absPos);
                          const after = fullText.slice(absPos);
                          const newId = `blk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

                          oldBlockTopsRef.current = snapshotVisibleBlocks();
                          newBlockIdRef.current = newId;
                          suppressBlurRef.current = true;

                          if (before.trim() === '----' || before.trim() === '---') {
                            chBlocks.splice(
                              bIdx,
                              1,
                              { id: `sb-${Date.now()}`, type: 'scene-break', raw: '' },
                              { id: newId, type: 'paragraph', raw: after },
                            );
                            onToast('已转换为场景转场符');
                          } else {
                            chBlocks[bIdx] = { ...blk, raw: before };
                            chBlocks.splice(bIdx + 1, 0, { id: newId, type: 'paragraph', raw: after });
                          }
                          pendingFocusRef.current = { chapterId: item.chapterId, blockId: newId, offset: 0 };
                          onUpdateChapterBlocks(item.chapterId, chBlocks);
                          return;
                        }

                        if (e.key === 'Backspace') {
                          const sel = window.getSelection();
                          const atStart = sel && sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).startOffset === 0 && item.sliceStart === 0;
                          if (atStart && bIdx > 0) {
                            e.preventDefault();
                            const prevBlk = chBlocks[bIdx - 1];
                            const blk = chBlocks[bIdx];
                            const fullCur = (e.currentTarget.textContent ?? '') + blk.raw.slice(item.sliceEnd);

                            oldBlockTopsRef.current = snapshotVisibleBlocks();
                            newBlockIdRef.current = null;
                            suppressBlurRef.current = true;

                            if (prevBlk.type === 'paragraph') {
                              const joinOffset = prevBlk.raw.length;
                              chBlocks[bIdx - 1] = { ...prevBlk, raw: prevBlk.raw + fullCur };
                              chBlocks.splice(bIdx, 1);
                              pendingFocusRef.current = { chapterId: item.chapterId, blockId: prevBlk.id, offset: joinOffset };
                            } else if (prevBlk.type === 'scene-break') {
                              chBlocks.splice(bIdx - 1, 1);
                              pendingFocusRef.current = { chapterId: item.chapterId, blockId: blk.id, offset: 0 };
                            }
                            onUpdateChapterBlocks(item.chapterId, chBlocks);
                          }
                        }
                      }}
                      onBlur={(e) => {
                        if (suppressBlurRef.current || mode !== 'text') return;
                        const chBlocks = [...(blocksMap[item.chapterId] ?? [])];
                        const bIdx = chBlocks.findIndex((b) => b.id === item.blockId);
                        if (bIdx < 0) return;
                        const blk = chBlocks[bIdx];
                        const updated = blk.raw.slice(0, item.sliceStart) + (e.currentTarget.textContent ?? '') + blk.raw.slice(item.sliceEnd);
                        if (updated.trim() === '') chBlocks.splice(bIdx, 1);
                        else chBlocks[bIdx] = { ...blk, raw: updated };
                        onUpdateChapterBlocks(item.chapterId, chBlocks);
                      }}
                      className={`prose-cn block-editable ${bodyFontClass}`}
                      style={{
                        fontSize: `${bodyPx}px`,
                        lineHeight: book.style.typography.leadingRatio,
                        textIndent: `${item.isContinuation ? 0 : book.style.typography.firstLineIndentEm}em`,
                        color: r.body.color,
                        fontWeight: r.body.fontWeight,
                        textAlign: r.body.align,
                      }}
                      dangerouslySetInnerHTML={{ __html: formatInlineCollapsed(item.raw, bodyPx) }}
                    />
                  </div>
                );
              })}
            </div>

            {book.style.headerFooter.showFootnote && pageObj.hasFootnote && (
              <div className="pt-2 w-full">
                <div className="w-1/3 border-t border-[#aaa] mb-1" />
                <div
                  className={fnClass}
                  style={{ fontSize: `${footPx}px`, lineHeight: 1.45, color: r.footnote.color, fontWeight: r.footnote.fontWeight }}
                >
                  {fnMark} 页底脚注自动归集本页；切至「改文字」点进正文即可展开编辑 [^1]。
                </div>
              </div>
            )}
          </div>

          {book.style.headerFooter.showPageNum && (
            <div
              className="absolute font-mono"
              style={{
                bottom: `${footY}px`,
                left: `${boxL}px`,
                right: `${boxR}px`,
                fontSize: `${pageNumPx}px`,
                color: r.pageNum.color,
                textAlign: pNumAlign,
              }}
            >
              {fmtPageNum(pageObj.pageNumber)}
            </div>
          )}
        </div>
        {renderDecorNodes(pageObj.pageNumber, pageObj.masterClass, pageObj.chapterId, pageObj.chapterTags)}
        {renderGuides(isRight)}
      </>
    );
  };

  // 目录页渲染
  const renderTocPage = () => {
    const fItem = +(3.4 * mm).toFixed(2);
    const fTiny = +(2.6 * mm).toFixed(2);
    const boxL = +((grid.bleedMm + book.style.margins.insideMm) * mm).toFixed(2);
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
                  {chapterStarts.map((c, idx) => (
                    <div key={c.chapterId} className="flex justify-between gap-2">
                      <span>
                        <span className="font-en-serif mr-2.5 inline-block w-4" style={{ color: book.style.typography.accentColor }}>
                          {c.number || idx + 1}
                        </span>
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
                  {chapterStarts.map((c, idx) => (
                    <div key={c.chapterId} className="flex items-baseline gap-2">
                      <span>
                        {CN_NUMS[idx + 1] ?? idx + 1}　{c.title}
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

  const hasFront = book.style.toc.enabled;
  const totalSpreads = Math.max(1, (hasFront ? 1 : 0) + Math.ceil(pages.length / 2));
  const safeSpread = Math.min(spread, totalSpreads - 1);
  const showingToc = hasFront && safeSpread === 0;
  const bodyIdxL = hasFront ? (safeSpread - 1) * 2 : safeSpread * 2;
  const pageL = showingToc ? null : (pages[bodyIdxL] ?? null);
  const pageR = showingToc ? null : (pages[bodyIdxL + 1] ?? null);

  const totalPhysicalPages = (hasFront ? (book.style.toc.versoBlank ? 2 : 1) : 0) + pages.length;

  useEffect(() => {
    document.documentElement.style.setProperty('--book-caret', book.style.typography.accentColor);
  }, [book.style.typography.accentColor]);

  return (
    <div ref={spreadViewRef} className="w-full max-w-[920px] flex flex-col items-center gap-3.5">
      {/* 隐藏离屏分页测量盒 */}
      <div
        ref={measureRef}
        aria-hidden="true"
        style={{ position: 'fixed', left: '-99999px', top: 0, visibility: 'hidden', pointerEvents: 'none' }}
      />

      <div className="w-full flex items-center justify-center gap-3">
        <button
          onClick={() => onSpreadChange(safeSpread - 1, 'pointer')}
          disabled={safeSpread <= 0}
          aria-label="向左翻页"
          className="w-9 h-9 rounded-full border border-stone-200 bg-white text-stone-800 hover:bg-stone-100 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center shrink-0 transition-colors text-base"
        >
          ‹
        </button>

        <div
          ref={bookContainerRef}
          data-binding={book.style.paper.binding}
          className={
            singlePage
              ? 'w-full max-w-[540px] book-spread rounded-[2px] single-mode'
              : 'flex-1 grid grid-cols-1 md:grid-cols-2 book-spread rounded-[2px]'
          }
        >
          <div
            ref={leftPageRef}
            className={`page-sheet page-left aspect-[154/216] ${singlePage ? 'hidden' : ''}`}
            style={{ background: book.style.paper.paperBgPreview }}
          >
            {showingToc ? (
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
            ) : (
              renderBodyPage(pageL, false)
            )}
          </div>

          <div
            ref={rightPageRef}
            className="page-sheet page-right aspect-[154/216]"
            style={{ background: book.style.paper.paperBgPreview }}
          >
            {showingToc ? renderTocPage() : renderBodyPage(pageR ?? pageL, true)}
          </div>
        </div>

        <button
          onClick={() => onSpreadChange(safeSpread + 1, 'pointer')}
          disabled={safeSpread >= totalSpreads - 1}
          aria-label="向右翻页"
          className="w-9 h-9 rounded-full border border-stone-200 bg-white text-stone-800 hover:bg-stone-100 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center shrink-0 transition-colors text-base"
        >
          ›
        </button>
      </div>

      {/* 页码圆点与实时规格条 */}
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-stone-500">
        <div className="flex items-center gap-1.5">
          {Array.from({ length: totalSpreads }, (_, i) => (
            <button
              key={i}
              onClick={() => onSpreadChange(i, 'pointer')}
              aria-label={`第 ${i + 1} 组对页`}
              className={`h-2 rounded-full transition-all duration-200 ${
                safeSpread === i ? 'w-5 bg-stone-900' : 'w-2 bg-stone-300 hover:bg-stone-400'
              }`}
            />
          ))}
        </div>
        <span className="font-mono text-stone-900">
          {showingToc
            ? '第 1–2 页 · 目录'
            : `第 ${pageL?.pageNumber ?? '—'}–${pageR?.pageNumber ?? '—'} 页 · ${pageL?.chapterTitle ?? pageR?.chapterTitle ?? ''}`}
        </span>
        <span>·</span>
        <span>
          {grid.trimWidthMm}×{grid.trimHeightMm}mm (+{grid.bleedMm}mm固定出血) · 版心 {grid.typeBoxWidthMm}mm · 约{' '}
          {grid.charsPerLine} 字/行 · 共 {totalPhysicalPages} 页
        </span>
      </div>
    </div>
  );
}
