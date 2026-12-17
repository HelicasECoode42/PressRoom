import type { BindingType, BookStyle, PaperSize } from '../schema/types';

export const PAPER_DIMENSIONS_MM: Record<Exclude<PaperSize, 'custom' | 'fold'>, { width: number; height: number }> = {
  a5: { width: 148, height: 210 },
  b6: { width: 128, height: 182 },
  a6: { width: 105, height: 148 },
  b5: { width: 182, height: 257 },
};

export const PAPER_RECOMMENDED_MARGINS: Record<
  Exclude<PaperSize, 'custom'>,
  { topMm: number; bottomMm: number; insideMm: number; outsideMm: number; fontSizePt: number }
> = {
  a5: { topMm: 22, bottomMm: 22, insideMm: 23, outsideMm: 18, fontSizePt: 9.5 },
  b6: { topMm: 19, bottomMm: 20, insideMm: 22, outsideMm: 15, fontSizePt: 9 },
  a6: { topMm: 16, bottomMm: 17, insideMm: 19, outsideMm: 12, fontSizePt: 8.5 },
  b5: { topMm: 24, bottomMm: 25, insideMm: 25, outsideMm: 20, fontSizePt: 10 },
  fold: { topMm: 14, bottomMm: 14, insideMm: 10, outsideMm: 10, fontSizePt: 8.5 },
};

export const BINDING_MIN_INSIDE_MM: Record<BindingType, number> = {
  'saddle-stitch': 19,
  'exposed-spine': 19,
  'smyth-sewn': 22,
  perfect: 23,
};

export const SHEET_THICKNESS_MM: Record<string, number> = {
  'dowling-70': 0.09,
  'dowling-80': 0.1,
  'dowling-100': 0.125,
  'bulky-novel-70': 0.11,
  'bulky-novel-80': 0.13,
  'bulky-novel-100': 0.155,
  'coated-80': 0.075,
  'coated-100': 0.095,
};

export interface GridMetrics {
  trimWidthMm: number;
  trimHeightMm: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
  bleedMm: number;
  typeBoxWidthMm: number;
  typeBoxHeightMm: number;
  bodyFontSizePt: number;
  charsPerLine: number;
  linesPerPage: number;
  minInsideMm: number;
  insideUnsafe: boolean;
  outsideUnsafe: boolean;
  lineDenseWarning: boolean;
  isFold: boolean;
  foldPanels: number;
  columns: 1 | 2;
}

/**
 * 固定出血线 + 可调版心大格子计算器：
 * 1) 成品线与 3mm 出血外边固定不变（骑马钉中缝无内侧出血；N 折页按折数等分面板）；
 * 2) 版心大格子由四边距决定；
 * 3) 正文字号取 roles.body.fontSizePt 单一真相源，缩小或放大字号时自动重算每行可容纳字数以填满整个版心格子。
 */
export function calculateGridMetrics(style: BookStyle): GridMetrics {
  const isFold = style.paper.size === 'fold';
  const foldPanels = isFold
    ? style.paper.foldKind === 'tri-roll'
      ? 3
      : Math.max(2, Math.min(6, style.paper.foldPanels ?? 3))
    : 1;
  const columns: 1 | 2 = !isFold && style.paper.columns === 2 ? 2 : 1;

  let dim: { width: number; height: number };
  if (isFold) {
    const sheet = style.paper.foldSheetMm ?? { width: 297, height: 210 };
    dim = { width: +(sheet.width / foldPanels).toFixed(1), height: sheet.height };
  } else if (style.paper.size === 'custom' && style.paper.customMm) {
    dim = style.paper.customMm;
  } else {
    const key = style.paper.size === 'custom' || style.paper.size === 'fold' ? 'a5' : style.paper.size;
    dim = PAPER_DIMENSIONS_MM[key];
  }

  const bleedMm = style.paper.bleedMm;
  const trimWidthMm = dim.width;
  const trimHeightMm = dim.height;
  // Fold panels meet at a crease. Their shared sheet carries the outer bleed.
  const insideBleed = style.paper.binding === 'saddle-stitch' ? 0 : bleedMm;
  const sheetWidthMm = isFold ? trimWidthMm : +(trimWidthMm + bleedMm + insideBleed).toFixed(2);
  const sheetHeightMm = +(trimHeightMm + bleedMm * 2).toFixed(2);

  const typeBoxWidthMm = +Math.max(32, trimWidthMm - style.margins.insideMm - style.margins.outsideMm).toFixed(1);
  const typeBoxHeightMm = +Math.max(60, trimHeightMm - style.margins.topMm - style.margins.bottomMm).toFixed(1);

  const bodyFontSizePt = style.roles.body.fontSizePt;
  const fontMm = bodyFontSizePt * 0.352778;
  const lineHeightMm = fontMm * style.typography.leadingRatio;

  const effectiveColW = columns === 2 ? Math.max(24, (typeBoxWidthMm - 6) / 2) : typeBoxWidthMm;
  const charsPerLine = Math.max(1, Math.floor(effectiveColW / fontMm));
  const linesPerPage = Math.max(1, Math.floor(typeBoxHeightMm / lineHeightMm));

  const minInsideMm = isFold ? 8 : BINDING_MIN_INSIDE_MM[style.paper.binding];
  const minOutsideMm = isFold ? 8 : trimWidthMm <= 110 ? 11 : 14;

  return {
    trimWidthMm,
    trimHeightMm,
    sheetWidthMm,
    sheetHeightMm,
    bleedMm,
    typeBoxWidthMm,
    typeBoxHeightMm,
    bodyFontSizePt,
    charsPerLine,
    linesPerPage,
    minInsideMm,
    insideUnsafe: style.margins.insideMm < minInsideMm,
    outsideUnsafe: style.margins.outsideMm < minOutsideMm,
    lineDenseWarning: charsPerLine > 38,
    isFold,
    foldPanels,
    columns,
  };
}

/** 按总内页数与纸张克重估算参考书脊厚度（向上取整到 0.5mm） */
export function estimateSpineMm(
  interiorPages: number,
  paperType: BookStyle['paper']['paperType'],
  weightGsm: BookStyle['paper']['paperWeightGsm'],
  measuredThicknessMm?: number,
): number {
  const key = `${paperType}-${weightGsm}`;
  const thickness = measuredThicknessMm !== undefined && Number.isFinite(measuredThicknessMm) &&
    measuredThicknessMm >= 0.01 && measuredThicknessMm <= 1
    ? measuredThicknessMm : (SHEET_THICKNESS_MM[key] ?? 0.1);
  const raw = (interiorPages / 2) * thickness + 0.5;
  return Math.ceil(raw * 2) / 2;
}
