import type { GridMetrics } from './gridCalculator';
import type { ContentBlock } from '../schema/types';

export function illustrationBox(grid: GridMetrics, block: Pick<ContentBlock, 'widthPercent' | 'fullPage' | 'caption' | 'artist'>, fontPt: number) {
  const fullPage = !!block.fullPage && !grid.isFold;
  const width = Math.max(15, Math.min(100, block.widthPercent ?? (fullPage ? 92 : 80)));
  const columnMm = fullPage || grid.columns === 1 ? grid.typeBoxWidthMm : (grid.typeBoxWidthMm - 6) / 2;
  const fontMm = fontPt * 25.4 / 72;
  const chars = Math.max(1, Math.floor(columnMm / fontMm));
  const lines = [block.caption, block.artist].reduce((n, text) =>
    n + (text ? Math.ceil((text.length + 4) / chars) : 0), 0);
  const maxHeight = Math.min(grid.typeBoxHeightMm * (fullPage ? 0.82 : 0.65),
    Math.max(1, grid.typeBoxHeightMm - lines * fontMm * 1.6 - 10));
  return { fullPage, width, maxHeight: +maxHeight.toFixed(2) };
}
