import type { BookStyle, ColophonConfig } from '../schema/types';
import { colophonUsesTocVerso } from '../print/colophon';

export type FrontMatterSlotKind = 'title' | 'title-verso' | 'toc' | 'toc-verso' | 'colophon';

export interface FrontMatterSlot {
  pageNumber: number;
  kind: FrontMatterSlotKind;
  label: string;
}

/** Single source of truth for ordered physical front-matter pages (1-indexed). */
export function buildFrontMatterSlots(
  toc: BookStyle['toc'],
  colophon: ColophonConfig | undefined,
  isFold: boolean,
): FrontMatterSlot[] {
  if (isFold) return [];
  const slots: FrontMatterSlot[] = [];
  if (toc.titlePageEnabled) {
    slots.push({ pageNumber: slots.length + 1, kind: 'title', label: '扉页' });
    if (toc.titlePageVersoBlank !== false) {
      slots.push({ pageNumber: slots.length + 1, kind: 'title-verso', label: '留白' });
    }
  }
  const usesTocVerso = colophonUsesTocVerso(toc, colophon, isFold);
  if (toc.enabled) {
    slots.push({ pageNumber: slots.length + 1, kind: 'toc', label: '目录' });
    if (toc.versoBlank) {
      if (usesTocVerso) {
        slots.push({ pageNumber: slots.length + 1, kind: 'colophon', label: colophon?.heading?.trim() || '刊本信息' });
      } else {
        slots.push({ pageNumber: slots.length + 1, kind: 'toc-verso', label: '留白' });
      }
    }
  }
  if (colophon?.enabled && colophon.placement === 'toc-verso' && !usesTocVerso) {
    slots.push({ pageNumber: slots.length + 1, kind: 'colophon', label: colophon.heading?.trim() || '刊本信息' });
  }
  return slots;
}

/** Body pages and front matter are mapped into true book spreads ([even | odd]) in two-page mode. */
export function pageViews(
  toc: BookStyle['toc'],
  foldPanels: number,
  single: boolean,
  colophon?: ColophonConfig,
) {
  const folded = foldPanels > 1;
  const titlePages = folded || !toc.titlePageEnabled ? 0 : toc.titlePageVersoBlank !== false ? 2 : 1;
  const tocPages = folded || !toc.enabled ? 0 : toc.versoBlank ? 2 : 1;
  const frontPages = buildFrontMatterSlots(toc, colophon, folded).length;
  const pagesPerView = folded ? foldPanels : single ? 1 : 2;
  const twoPageBook = !folded && !single;
  const frontViews = twoPageBook
    ? Math.floor(frontPages / 2) + (frontPages > 0 ? 1 : 0)
    : Math.ceil(frontPages / pagesPerView);
  const viewCount = (bodyPages: number) => {
    if (twoPageBook) {
      const total = frontPages + bodyPages;
      return Math.max(1, Math.floor(total / 2) + 1);
    }
    return Math.max(1, frontViews + Math.ceil(bodyPages / pagesPerView));
  };
  const bodyIndex = (view: number) => {
    if (twoPageBook) {
      const leftPage = view === 0 ? 0 : view * 2;
      const rightPage = view * 2 + 1;
      if (leftPage > frontPages) return leftPage - frontPages - 1;
      return Math.max(0, rightPage - frontPages - 1);
    }
    return (view - frontViews) * pagesPerView;
  };
  const viewForPage = (page: number) => {
    if (twoPageBook) return Math.floor(Math.max(1, page) / 2);
    return page <= frontPages
      ? Math.floor((page - 1) / pagesPerView)
      : frontViews + Math.floor((page - frontPages - 1) / pagesPerView);
  };
  /** 1-indexed first visible physical page for a given view/spread index. */
  const firstPageOfView = (view: number) => {
    const safeView = Math.max(0, view);
    if (twoPageBook) return safeView === 0 ? 1 : safeView * 2;
    return safeView < frontViews
      ? safeView * pagesPerView + 1
      : frontPages + (safeView - frontViews) * pagesPerView + 1;
  };
  return {
    titlePages,
    tocPages,
    frontPages,
    frontViews,
    pagesPerView,
    twoPageBook,
    viewCount,
    bodyIndex,
    viewForPage,
    firstPageOfView,
  };
}
