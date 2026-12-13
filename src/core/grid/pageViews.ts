import type { BookStyle } from '../schema/types';

/** Body pages are grouped separately from the optional contents and blank verso. */
export function pageViews(toc: BookStyle['toc'], foldPanels: number, single: boolean) {
  const folded = foldPanels > 1;
  const frontPages = folded || !toc.enabled ? 0 : toc.versoBlank ? 2 : 1;
  const pagesPerView = folded ? foldPanels : single ? 1 : 2;
  const frontViews = Math.ceil(frontPages / pagesPerView);
  return {
    frontPages,
    frontViews,
    pagesPerView,
    viewCount: (bodyPages: number) => Math.max(1, frontViews + Math.ceil(bodyPages / pagesPerView)),
    bodyIndex: (view: number) => (view - frontViews) * pagesPerView,
    viewForPage: (page: number) => page <= frontPages
      ? Math.floor((page - 1) / pagesPerView)
      : frontViews + Math.floor((page - frontPages - 1) / pagesPerView),
  };
}
