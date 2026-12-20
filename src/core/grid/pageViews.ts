import type { BookStyle } from '../schema/types';

/** Body pages and front matter are mapped into true book spreads ([even | odd]) in two-page mode. */
export function pageViews(toc: BookStyle['toc'], foldPanels: number, single: boolean) {
  const folded = foldPanels > 1;
  const frontPages = folded || !toc.enabled ? 0 : toc.versoBlank ? 2 : 1;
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
  return {
    frontPages,
    frontViews,
    pagesPerView,
    twoPageBook,
    viewCount,
    bodyIndex,
    viewForPage,
  };
}
