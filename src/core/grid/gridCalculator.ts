import type { BindingType, BookStyle, PaperSize } from '../schema/types';

export const PAPER_DIMENSIONS_MM: Record<Exclude<PaperSize, 'custom'>, { width: number; height: number }> = {
  a5: { width: 148, height: 210 },
  b6: { width: 128, height: 182 },
  a6: { width: 105, height: 148 },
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
}

/**
 * 固定出血线 + 可调版心大格子计算器：
 * 1) 成品线与 3mm 出血外边固定不变；
 * 2) 版心大格子由四边距决定；
 * 3) 正文字号取 roles.body.fontSizePt 单一真相源，缩小或放大字号时自动重算每行可容纳字数以填满整个版心格子。
 */
export function calculateGridMetrics(style: BookStyle): GridMetrics {
  const dim =
    style.paper.size === 'custom' && style.paper.customMm
      ? style.paper.customMm
      : PAPER_DIMENSIONS_MM[style.paper.size === 'custom' ? 'a5' : style.paper.size];

  const bleedMm = style.paper.bleedMm;
  const trimWidthMm = dim.width;
  const trimHeightMm = dim.height;
  const sheetWidthMm = +(trimWidthMm + bleedMm * 2).toFixed(2);
  const sheetHeightMm = +(trimHeightMm + bleedMm * 2).toFixed(2);

  const typeBoxWidthMm = +Math.max(40, trimWidthMm - style.margins.insideMm - style.margins.outsideMm).toFixed(1);
  const typeBoxHeightMm = +Math.max(70, trimHeightMm - style.margins.topMm - style.margins.bottomMm).toFixed(1);

  const bodyFontSizePt = style.roles.body.fontSizePt;
  const fontMm = bodyFontSizePt * 0.352778;
  const lineHeightMm = fontMm * style.typography.leadingRatio;

  const charsPerLine = Math.max(1, Math.floor(typeBoxWidthMm / fontMm));
  const linesPerPage = Math.max(1, Math.floor(typeBoxHeightMm / lineHeightMm));

  const minInsideMm = BINDING_MIN_INSIDE_MM[style.paper.binding];
  const minOutsideMm = trimWidthMm <= 110 ? 11 : 14;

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
    lineDenseWarning: charsPerLine > 36,
  };
}

/** 按总内页数与纸张克重估算参考书脊厚度（向上取整到 0.5mm） */
export function estimateSpineMm(
  interiorPages: number,
  paperType: BookStyle['paper']['paperType'],
  weightGsm: BookStyle['paper']['paperWeightGsm'],
): number {
  const key = `${paperType}-${weightGsm}`;
  const thickness = SHEET_THICKNESS_MM[key] ?? 0.1;
  const raw = (interiorPages / 2) * thickness + 0.5;
  return Math.ceil(raw * 2) / 2;
}
