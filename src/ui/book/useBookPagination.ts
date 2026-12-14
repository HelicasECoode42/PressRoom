import { useEffect, useState, type RefObject } from 'react';
import { illustrationBox } from '../../core/grid/illustration';
import { pageViews } from '../../core/grid/pageViews';
import type { GridMetrics } from '../../core/grid/gridCalculator';
import type { BookProject, ContentBlock, FontDescriptor, PageMasterClass } from '../../core/schema/types';
import { escapeHtml, getFontCssClass } from './previewText';
import { chapterAuthor } from '../../core/text/chapterAuthor';
import { allowsColumnBreak } from '../../core/text/lineBreak';

export interface PaginatedChapterStart {
  chapterId: string;
  number: string;
  title: string;
  author?: string;
  hideInToc?: boolean;
  pageNumber: number;
  spreadIndex: number;
}

interface PaginatedItem {
  chapterId: string;
  blockId: string;
  type: 'chapter-header' | 'section' | 'scene-break' | 'paragraph' | 'letter' | 'poem' | 'image';
  raw: string;
  number?: string;
  title?: string;
  subtitle?: string;
  author?: string;
  signature?: string;
  date?: string;
  assetId?: string;
  widthPercent?: number;
  caption?: string;
  artist?: string;
  fullPage?: boolean;
  isContinuation?: boolean;
  sliceStart: number;
  sliceEnd: number;
}

export interface PaginatedPage {
  pageNumber: number;
  chapterId: string;
  chapterTitle: string;
  chapterTags: string[];
  isChapterStart: boolean;
  isBlankPad?: boolean;
  isIllustrationPage?: boolean;
  isMetadataPage?: boolean;
  isColophonPage?: boolean;
  hideHeader?: boolean;
  masterClass: PageMasterClass;
  heading?: PaginatedItem;
  /** 章首全宽前言块（如 AO3 标签档案盒 / Summary / Notes），双栏模式下跨两栏排布在正文上方 */
  prefaceBlocks?: PaginatedItem[];
  columns: PaginatedItem[][];
}

export interface BlockLocation {
  chapterId: string;
  pageNumber: number;
  spreadIndex: number;
  sliceStart: number;
  sliceEnd: number;
}

export interface PaginationInfo {
  totalPhysicalPages: number;
  totalSpreads: number;
  chapterStarts: PaginatedChapterStart[];
  blockLocations: Record<string, BlockLocation[]>;
}

export function useBookPagination(
  book: BookProject,
  blocksMap: Record<string, ContentBlock[]>,
  allFonts: FontDescriptor[],
  imageUrls: Record<string, string>,
  grid: GridMetrics,
  mm: number,
  singlePage: boolean,
  measureRef: RefObject<HTMLDivElement | null>,
  formatInlineCollapsed: (raw: string, bodyPx: number, sliceStart?: number, sliceEnd?: number) => string,
  onPaginationComputed: (info: PaginationInfo) => void,
) {
  const [ratios, setRatios] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    const loads = Object.entries(imageUrls).map(async ([id, src]) => {
      const image = new Image();
      image.src = src;
      try {
        await image.decode();
        return [id, image.naturalHeight / image.naturalWidth] as const;
      } catch {
        return [id, 0] as const;
      }
    });
    void Promise.all(loads).then(values => {
      if (!cancelled) setRatios(Object.fromEntries(values));
    });
    return () => { cancelled = true; };
  }, [imageUrls]);
  const [pages, setPages] = useState<PaginatedPage[]>([]);
  const [chapterStarts, setChapterStarts] = useState<PaginatedChapterStart[]>([]);
  // 连续跨页分页引擎（缩小字号、收紧间距、删改文字后，后页自动往前补满！）
  useEffect(() => {
    const stage = measureRef.current;
    if (!stage) return;

    const r = book.style.roles;
    const colCount = grid.columns;
    const boxW = +(grid.typeBoxWidthMm * mm).toFixed(2);
    const colW = colCount === 2 ? Math.max(1, (boxW - 6 * mm) / 2) : boxW;
    const columnHeight = grid.typeBoxHeightMm * mm;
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
    const numberFontClass = getFontCssClass(r.chapterNum.fontId, allFonts);
    const authorFontClass = getFontCssClass(r.chapterAuthor.fontId, allFonts);
    const openerDetails = { standard: 0, 'route-modern': 14, 'editorial-sans': 10.5, 'dual-column': 11, 'ao3-classic': 0 };

    stage.style.width = `${colW}px`;

    const measureHtml = (html: string) => {
      stage.innerHTML = html;
      return stage.firstElementChild ? stage.firstElementChild.getBoundingClientRect().height : 0;
    };

    const nextPages: PaginatedPage[] = [];
    const nextStarts: PaginatedChapterStart[] = [];
    let curPage: PaginatedPage | null = null;
    const fnReservePx = book.style.headerFooter.showFootnote ? +(15 * mm).toFixed(1) : 0;
    const views = pageViews(book.style.toc, grid.foldPanels, singlePage);
    const startOffsetPage = views.frontPages + 1;

    // 折页开启「第 1 折留作封面」时，只空出第 1 个折面（整张纸的 1/N），正文紧接着从第 2 折起排
    if (grid.isFold && book.style.paper.foldReserveCoverSide) {
      nextPages.push({
        pageNumber: startOffsetPage,
        chapterId: '__fold-cover__',
        chapterTitle: '第 1 折封面预留',
        chapterTags: [],
        isChapterStart: true,
        isBlankPad: true,
        masterClass: 'front-toc',
        columns: Array.from({ length: colCount }, () => []),
      });
    }

    // 刊本信息 / Staff 页：若目录背面不可用，作为独立前页置于正文第一章之前
    const colophon = book.colophon;
    const colophonUsesTocVerso =
      !grid.isFold &&
      colophon?.enabled === true &&
      colophon.placement === 'toc-verso' &&
      book.style.toc.enabled &&
      book.style.toc.versoBlank;
    if (!grid.isFold && colophon?.enabled && colophon.placement === 'toc-verso' && !colophonUsesTocVerso) {
      nextPages.push({
        pageNumber: startOffsetPage + nextPages.length,
        chapterId: '__colophon__',
        chapterTitle: colophon.heading || '刊本信息',
        chapterTags: [],
        isChapterStart: true,
        isColophonPage: true,
        hideHeader: true,
        masterClass: 'front-toc',
        columns: Array.from({ length: colCount }, () => []),
      });
    }

    const openPage = (
      chId: string,
      chTitle: string,
      chTags: string[],
      chKind: string,
      isChapterStart: boolean,
      hideHeader = false,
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
        hideHeader,
        masterClass,
        columns: Array.from({ length: colCount }, () => []),
      };
    };

    for (const chId of book.chapterOrder) {
      const ch = book.chapters[chId];
      if (!ch) continue;
      let chBlocks = blocksMap[chId] ?? [];
      const singleLineTitle = ch.title.replace(/\s*\n+\s*/g, ' ').trim();
      const hideTitle = ch.hideTitle === true;
      const meta = chBlocks[0];
      if (!grid.isFold && book.style.templateId === 'ao3-classic' && book.style.typography.separateMetadataPage &&
          meta?.type === 'letter' && meta.title === 'AO3-META') {
        openPage(chId, singleLineTitle, ch.tags, ch.kind, false, true);
        const front = curPage!;
        front.isMetadataPage = true;
        front.masterClass = 'front-toc';
        front.heading = {
          chapterId: chId, blockId: 'meta-' + chId, type: 'chapter-header', title: book.meta.title,
          author: book.meta.author, raw: book.meta.title, sliceStart: 0, sliceEnd: book.meta.title.length,
        };
        front.prefaceBlocks = [{
          chapterId: chId, blockId: meta.id, type: 'letter', title: meta.title,
          raw: meta.raw, sliceStart: 0, sliceEnd: meta.raw.length,
        }];
        chBlocks = chBlocks.slice(1);
      }
      const author = chapterAuthor(book, ch);

      openPage(chId, singleLineTitle, ch.tags, ch.kind, true, hideTitle);
      const cp = curPage!;
      const displayNum = book.meta.hideChapterNumber ? '' : (ch.number ?? '');
      nextStarts.push({
        chapterId: chId,
        number: displayNum,
        title: singleLineTitle,
        author,
        hideInToc: hideTitle,
        pageNumber: cp.pageNumber,
        spreadIndex: views.viewForPage(cp.pageNumber),
      });

      stage.style.width = `${boxW}px`;
      const headerH = hideTitle
        ? 0
        : measureHtml(
            `<div style="padding-bottom:${5.5 * mm + (openerDetails[book.style.templateId] ?? 0)}px">
              ${displayNum ? `<div class="${numberFontClass}" style="font-size:${chNumPx}px;font-weight:${r.chapterNum.fontWeight};letter-spacing:.24em">${escapeHtml(displayNum)}</div>` : ''}
              <div class="${titleFontClass}" style="font-size:${chTitlePx}px;font-weight:${r.chapterTitle.fontWeight};margin-top:2px;letter-spacing:.12em;white-space:pre-line">${escapeHtml(ch.title)}</div>
              ${author ? `<div class="${authorFontClass}" style="font-size:${chAuthorPx}px;font-weight:${r.chapterAuthor.fontWeight};margin-top:4px">文 / ${escapeHtml(author)}</div>` : ''}
            </div>`,
          );

      // 将章首连续的 AO3 元数据盒 / Summary / Notes 作为全宽前言块，双栏模式下跨栏置顶，不再挤进窄栏
      const isAo3PrefaceBlock = (blk: ContentBlock) =>
        blk.type === 'letter' && (blk.title === 'AO3-META' || blk.title === 'Summary' || blk.title === 'Notes');
      let bodyStartIndex = 0;
      let prefaceH = 0;
      const quotePxFull = +(r.quote.fontSizePt * 0.352778 * mm).toFixed(2);
      const quoteFontClassFull = getFontCssClass(r.quote.fontId, allFonts);
      const openerPrefaceItems: PaginatedItem[] = [];
      if (!grid.isFold) {
        while (bodyStartIndex < chBlocks.length && isAo3PrefaceBlock(chBlocks[bodyStartIndex])) {
          const blk = chBlocks[bodyStartIndex];
          let blkH = 0;
          if (blk.title === 'AO3-META') {
            const metaPx = Math.max(7, +(quotePxFull * 0.86).toFixed(2));
            const rowsHtml = blk.raw
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const idx = line.indexOf(':');
                if (idx > 0) {
                  return `<div style="white-space:nowrap">${escapeHtml(line.slice(0, idx + 1))}</div><div style="min-width:0;overflow-wrap:anywhere">${escapeHtml(line.slice(idx + 1).trim())}</div>`;
                }
                return `<div></div><div>${escapeHtml(line)}</div>`;
              })
              .join('');
            blkH = measureHtml(
              `<div class="${quoteFontClassFull}" style="margin:2px 0 10px;padding:8px 10px;border:0.75px solid #ccc;font-size:${metaPx}px;line-height:1.5;display:grid;grid-template-columns:minmax(72px,26%) minmax(0,1fr);gap:4px 10px">${rowsHtml}</div>`,
            );
          } else {
            blkH = measureHtml(
              `<div class="${quoteFontClassFull}" style="margin:6px 0 8px;font-size:${quotePxFull}px;line-height:1.6"><div style="padding-bottom:2px;margin-bottom:5px;border-bottom:0.75px solid #ccc">${escapeHtml(blk.title ?? '')}:</div><div style="padding-left:0.4em;white-space:pre-wrap">${formatInlineCollapsed(blk.raw, quotePxFull)}</div></div>`,
            );
          }
          // 双栏模式下，AO3 标签盒 / Summary / Notes 绝不掉进窄双栏，全部归入全宽前言
          if (colCount === 1 && headerH + prefaceH + blkH > columnHeight - 16) break;
          prefaceH += blkH;
          openerPrefaceItems.push({
            chapterId: chId,
            blockId: blk.id,
            type: 'letter',
            raw: blk.raw,
            title: blk.title,
            signature: blk.signature,
            date: blk.date,
            sliceStart: 0,
            sliceEnd: blk.raw.length,
          });
          bodyStartIndex++;
        }
      }
      if (openerPrefaceItems.length > 0) {
        cp.prefaceBlocks = openerPrefaceItems;
      }

      stage.style.width = `${colW}px`;
      if (!hideTitle) {
        cp.heading = {
          chapterId: chId,
          blockId: `ch-hdr-${chId}`,
          type: 'chapter-header',
          raw: ch.title,
          number: displayNum || undefined,
          title: ch.title,
          subtitle: ch.subtitle,
          author,
          sliceStart: 0,
          sliceEnd: ch.title.length,
        };
      }

      const lineHeight = bodyPx * book.style.typography.leadingRatio;
      const footnoteSpace = chBlocks.some(block => block.footnotes && Object.keys(block.footnotes).length) ? fnReservePx : 0;
      // Keep space for the footnote box even if its reference first appears in the right column.
      const bodyHeight = columnHeight - footnoteSpace;
      const measurePara = (fullRaw: string, sliceStart: number, sliceEnd: number, continuation: boolean) =>
        measureHtml(
          `<p class="prose-cn ${bodyFontClass}" style="font-size:${bodyPx}px;line-height:${book.style.typography.leadingRatio};text-indent:${continuation ? 0 : book.style.typography.firstLineIndentEm}em;font-weight:${r.body.fontWeight};letter-spacing:${r.body.trackingEm ?? 0}em;text-align:${r.body.align}">${formatInlineCollapsed(fullRaw, bodyPx, sliceStart, sliceEnd) || '&nbsp;'}</p>`,
        );

      const remainingAfterPreface = bodyHeight - headerH - prefaceH;
      const prefaceFilledOpener = openerPrefaceItems.length > 0 && remainingAfterPreface < lineHeight * 2.5;
      const chapterOpenerHeight = prefaceFilledOpener ? bodyHeight : Math.max(lineHeight, remainingAfterPreface);
      const bodyBlocks = chBlocks.slice(bodyStartIndex);
      let columnLimit = chapterOpenerHeight;
      if (colCount === 2 && !prefaceFilledOpener && bodyBlocks.every((block) => block.type === 'paragraph')) {
        let estimatedHeight = Math.max(0, bodyBlocks.length - 1) * paraGapPx;
        for (const block of bodyBlocks) {
          if (estimatedHeight > chapterOpenerHeight) break;
          estimatedHeight += measurePara(block.raw, 0, block.raw.length, false);
        }
        if (estimatedHeight >= 2 * lineHeight && estimatedHeight <= chapterOpenerHeight) {
          columnLimit = Math.ceil(estimatedHeight / (2 * lineHeight)) * lineHeight + 0.1;
        }
      }

      let columnIndex = 0;
      let usedHeight = 0;
      let forceNewPageBeforeNext = prefaceFilledOpener;
      const currentColumn = () => curPage!.columns[columnIndex];
      const advanceColumn = () => {
        if (columnIndex + 1 === colCount) {
          openPage(chId, singleLineTitle, ch.tags, ch.kind, false, hideTitle);
          columnIndex = 0;
        } else {
          columnIndex++;
        }
        columnLimit = curPage!.isChapterStart ? chapterOpenerHeight : bodyHeight;
        usedHeight = 0;
      };

      for (const block of bodyBlocks) {
        // 轻小说式独立插图页：独占一页（无页眉页码），前后自动分页
        if (block.type === 'image' && block.fullPage && !grid.isFold) {
          openPage(chId, singleLineTitle, ch.tags, ch.kind, false, true);
          curPage!.isIllustrationPage = true;
          curPage!.masterClass = 'special-page';
          curPage!.columns[0].push({
            chapterId: chId,
            blockId: block.id,
            type: 'image',
            raw: block.raw,
            assetId: block.assetId,
            widthPercent: block.widthPercent,
            caption: block.caption,
            artist: block.artist,
            fullPage: true,
            sliceStart: 0,
            sliceEnd: block.raw.length,
          });
          columnIndex = 0;
          usedHeight = bodyHeight;
          forceNewPageBeforeNext = true;
          continue;
        }

        if (forceNewPageBeforeNext) {
          openPage(chId, singleLineTitle, ch.tags, ch.kind, false, hideTitle);
          columnIndex = 0;
          columnLimit = bodyHeight;
          usedHeight = 0;
          forceNewPageBeforeNext = false;
        }

        if (block.type === 'scene-break' || block.type === 'section' || block.type === 'letter' || block.type === 'poem' || block.type === 'image') {
          const quotePx = +(r.quote.fontSizePt * 0.352778 * mm).toFixed(2);
          const quoteFontClass = getFontCssClass(r.quote.fontId, allFonts);
          const measureBlock = () => {
            if (block.type === 'scene-break') {
              const symbol = book.style.typography.sceneBreakSymbol;
              if (!symbol || symbol === '—') return 2 * gapPx + (symbol ? 0.75 : 0);
              return measureHtml(
                `<div style="padding:${gapPx}px 0;text-align:center;font-size:${secTitlePx}px">${escapeHtml(book.style.typography.sceneBreakSymbol || ' ')}</div>`,
              );
            }
            if (block.type === 'section') {
              const sectionTop = currentColumn().length > 0 ? 18 * 0.352778 * mm : 0;
              return measureHtml(
                `<div style="padding-top:${sectionTop}px;padding-bottom:${10 * 0.352778 * mm}px"><span style="font-size:${secNumPx}px">${escapeHtml(block.number ?? '')}</span> <span style="font-size:${secTitlePx}px">${escapeHtml(block.title ?? block.raw)}</span></div>`,
              );
            }
            if (block.type === 'image') {
              const box = illustrationBox(grid, block, r.footnote.fontSizePt);
              const ratio = ratios[block.assetId ?? ''];
              const height = ratio ? Math.min(box.maxHeight * mm, colW * box.width / 100 * ratio) : box.maxHeight * mm;
              const foot = r.footnote.fontSizePt * 0.352778 * mm;
              const caption = block.caption ? `<div style="font-size:${foot}px;margin-top:6px">${escapeHtml(block.caption)}</div>` : '';
              const artist = block.artist ? `<div style="font-size:${Math.max(7, foot * 0.92)}px;margin-top:${caption ? 2 : 6}px">${escapeHtml(block.artist.startsWith('@') ? block.artist : '插图 / ' + block.artist)}</div>` : '';
              return measureHtml(`<div class="${getFontCssClass(r.footnote.fontId, allFonts)}" style="display:flex;flex-direction:column;align-items:center;padding:${8 * 0.352778 * mm}px 0;overflow-wrap:anywhere"><div style="height:${height}px"></div>${caption}${artist}</div>`);
            }
            if (block.type === 'letter' && block.title === 'AO3-META') {
              const metaPx = Math.max(7, +(quotePx * 0.88).toFixed(2));
              const rowsHtml = block.raw
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean)
                .map((line) => {
                  const idx = line.indexOf(':');
                  if (idx > 0) {
                    return `<div style="font-weight:700;white-space:nowrap">${escapeHtml(line.slice(0, idx + 1))}</div><div>${escapeHtml(line.slice(idx + 1).trim())}</div>`;
                  }
                  return `<div></div><div>${escapeHtml(line)}</div>`;
                })
                .join('');
              return measureHtml(
                `<div class="${quoteFontClass}" style="margin:2px 0 6px;padding:7px 9px;border:0.75px solid #666;font-size:${metaPx}px;line-height:1.45;display:grid;grid-template-columns:auto 1fr;gap:3.5px 7px">${rowsHtml}</div>`,
              );
            }
            if (block.type === 'letter' && (block.title === 'Summary' || block.title === 'Notes')) {
              return measureHtml(
                `<div class="${quoteFontClass}" style="margin:4px 0 6px;font-size:${quotePx}px;line-height:1.55"><div style="font-weight:700;margin-bottom:2px">${escapeHtml(block.title)}</div><div style="padding:2px 0.4em 2px 0.9em;border-left:1.5px solid #999;white-space:pre-wrap">${formatInlineCollapsed(block.raw, quotePx)}</div></div>`,
              );
            }
            return measureHtml(
              `<div class="${quoteFontClass}" style="padding:${8 * 0.352778 * mm}px 1em ${8 * 0.352778 * mm}px 2em;font-size:${quotePx}px;line-height:${book.style.typography.leadingRatio};white-space:pre-wrap">${formatInlineCollapsed(block.raw, quotePx)}${block.signature ? `<div>${escapeHtml(block.signature)}</div>` : ''}${block.date ? `<div>${escapeHtml(block.date)}</div>` : ''}</div>`,
            );
          };
          let height = measureBlock();
          if (usedHeight + height > columnLimit && (usedHeight > 0 || curPage!.isChapterStart)) {
            advanceColumn();
            height = measureBlock();
          }
          currentColumn().push({
            chapterId: chId,
            blockId: block.id,
            type: block.type,
            raw: block.raw,
            number: block.number,
            title: block.title,
            signature: block.signature,
            date: block.date,
            assetId: block.assetId,
            widthPercent: block.widthPercent,
            caption: block.caption,
            artist: block.artist,
            fullPage: block.fullPage && !grid.isFold,
            sliceStart: 0,
            sliceEnd: block.raw.length,
          });
          usedHeight += height;
          continue;
        }

        // Build UTF-16 boundaries once so each column can probe just the next few lines.
        const raw = block.raw;
        const characters = Array.from(raw);
        const ends = [0];
        for (const character of characters) ends.push(ends.at(-1)! + character.length);
        let start = 0;
        while (true) {
          const offset = ends[start];
          const continuation = start > 0;
          const previous = currentColumn().at(-1);
          const gapBefore = previous?.type === 'paragraph' ? paraGapPx : 0;
          const available = columnLimit - usedHeight - gapBefore;
          const canAdvance = usedHeight > 0 || curPage!.isChapterStart;
          if (available + 0.1 < lineHeight && canAdvance) {
            advanceColumn();
            continue;
          }

          const heights = new Map<number, number>();
          const measureEnd = (end: number) => {
            const cached = heights.get(end);
            if (cached !== undefined) return cached;
            const height = measurePara(raw, offset, ends[end], continuation);
            heights.set(end, height);
            return height;
          };
          const last = characters.length;
          const estimated = Math.max(1, Math.ceil(available / lineHeight * grid.charsPerLine));
          let upper = Math.min(last, start + estimated);
          let best = start;
          while (measureEnd(upper) <= available + 0.1) {
            best = upper;
            if (upper === last) break;
            upper = Math.min(last, start + 2 * (upper - start));
          }
          let lower = best + 1;
          upper -= 1;
          while (lower <= upper) {
            const middle = (lower + upper) >> 1;
            if (measureEnd(middle) <= available + 0.1) {
              best = middle;
              lower = middle + 1;
            } else {
              upper = middle - 1;
            }
          }

          let end = best;
          if (end !== last) {
            while (end > start && !allowsColumnBreak(raw, ends[end], characters[end - 1], characters[end] ?? '')) end--;
            if (end === start && canAdvance) {
              advanceColumn();
              continue;
            }
            if (end === start) end = Math.max(start + 1, best);
          }
          const length = ends[end] - offset;
          const chunk = raw.slice(offset, ends[end]);
          currentColumn().push({
            chapterId: chId,
            blockId: block.id,
            type: 'paragraph',
            raw: chunk,
            isContinuation: continuation,
            sliceStart: offset,
            sliceEnd: offset + length,
          });
          usedHeight += gapBefore + measureEnd(end);
          start = end;
          if (start === characters.length) break;
          advanceColumn();
        }
      }
    }

    if (curPage) nextPages.push(curPage);
    // 刊本信息 / Staff 页置于全书最末（版权页）
    if (!grid.isFold && colophon?.enabled && colophon.placement === 'back-matter') {
      if (curPage) {
        nextPages.push(curPage);
        curPage = null;
      }
      nextPages.push({
        pageNumber: startOffsetPage + nextPages.length,
        chapterId: '__colophon__',
        chapterTitle: colophon.heading || '刊本信息',
        chapterTags: [],
        isChapterStart: true,
        isColophonPage: true,
        hideHeader: true,
        masterClass: 'back-matter',
        columns: Array.from({ length: colCount }, () => []),
      });
    }

    const trailingBlanks = !grid.isFold ? Math.max(0, Math.min(8, book.style.paper.trailingBlankPages ?? 0)) : 0;
    for (let i = 0; i < trailingBlanks; i++) {
      const pageNumber = startOffsetPage + nextPages.length;
      nextPages.push({
        pageNumber,
        chapterId: '__blank__',
        chapterTitle: '空白补页',
        chapterTags: [],
        isChapterStart: true,
        isBlankPad: true,
        masterClass: 'back-matter',
        columns: Array.from({ length: colCount }, () => []),
      });
    }
    stage.innerHTML = '';

    const totalPhysicalPages = views.frontPages + nextPages.length;
    const totalSpreads = views.viewCount(nextPages.length);

    const blockLocations: Record<string, BlockLocation[]> = {};
    nextPages.forEach((pg) => {
      const spreadIdx = views.viewForPage(pg.pageNumber);
      const items = [...(pg.heading ? [pg.heading] : []), ...(pg.prefaceBlocks ?? []), ...pg.columns.flat()];
      for (const it of items) {
        (blockLocations[it.blockId] ??= []).push({
            chapterId: it.chapterId,
            pageNumber: pg.pageNumber,
            spreadIndex: spreadIdx,
            sliceStart: it.sliceStart,
            sliceEnd: it.sliceEnd,
        });
      }
    });

    setPages(nextPages);
    setChapterStarts(nextStarts);
    onPaginationComputed({ totalPhysicalPages, totalSpreads, chapterStarts: nextStarts, blockLocations });
  }, [
    allFonts,
    ratios,
    blocksMap,
    book.id,
    book.isAnthology,
    book.meta.title,
    book.meta.author,
    book.meta.hidePersonalByline,
    book.chapterOrder,
    book.chapters,
    book.style.roles,
    book.style.paper.trailingBlankPages,
    book.style.paper.foldReserveCoverSide,
    book.style.templateId,
    book.style.typography,
    book.style.headerFooter.showFootnote,
    book.style.toc,
    book.colophon,
    formatInlineCollapsed,
    grid.columns,
    grid.foldPanels,
    grid.charsPerLine,
    grid.typeBoxHeightMm,
    grid.typeBoxWidthMm,
    mm,
    measureRef,
    singlePage,
    onPaginationComputed,
  ]);

  return { pages, chapterStarts };
}
