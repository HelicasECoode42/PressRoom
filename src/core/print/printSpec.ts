import { calculateGridMetrics, estimateSpineMm } from '../grid/gridCalculator';
import type { BindingType, BookStyle } from '../schema/types';

export interface PrintSpecIssue {
  code: string;
  severity: 'error' | 'warning';
  title: string;
  detail: string;
}

export interface PrintSpecSummary {
  bindingLabel: string;
  isFold: boolean;
  trimWidthMm: number;
  trimHeightMm: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
  bleedNote: string;
  totalPages: number;
  estimatedSpineMm: number;
  padPagesNeeded: number;
  issues: PrintSpecIssue[];
}

export const BINDING_META: Record<
  BindingType,
  { label: string; shortLabel: string; optionText: string; maxPages?: number; minPages?: number; pageMultiple: number }
> = {
  perfect: {
    label: '无线胶装',
    shortLabel: '胶装',
    optionText: '无线胶装 (订口≥23mm · 四周3mm出血 · 偶数页)',
    minPages: 24,
    pageMultiple: 2,
  },
  'smyth-sewn': {
    label: '锁线胶装',
    shortLabel: '锁线',
    optionText: '锁线胶装 (订口≥22mm · 平摊 · 建议8P倍数)',
    pageMultiple: 8,
  },
  'exposed-spine': {
    label: '裸脊锁线',
    shortLabel: '裸脊',
    optionText: '裸脊锁线 (订口≥19mm · 180°平摊 · 建议8P倍数)',
    pageMultiple: 8,
  },
  'saddle-stitch': {
    label: '骑马钉',
    shortLabel: '骑马钉',
    optionText: '骑马钉 (订口≥19mm · 中缝无出血 · 4的倍数 ≤64P)',
    maxPages: 64,
    pageMultiple: 4,
  },
};

export const PAPER_TYPE_LABELS: Record<BookStyle['paper']['paperType'], string> = {
  dowling: '道林纸（顺滑米白）',
  'bulky-novel': '轻型纸（蓬松轻巧）',
  coated: '铜版纸（光滑彩印）',
};

export const PAPER_WEIGHT_OPTIONS: ReadonlyArray<BookStyle['paper']['paperWeightGsm']> = [70, 80, 100];

/**
 * 纯函数印厂送印规格校验器：
 * 严格对齐国内同人印厂常见内页规则（出血固定 3mm、骑马钉 4P 倍数与 64P 上限、胶装偶数页、锁线成帖提示与书脊预估）。
 */
export function evaluatePrintSpec(style: BookStyle, totalPhysicalPages: number): PrintSpecSummary {
  const grid = calculateGridMetrics(style);
  const binding = style.paper.binding;
  const meta = BINDING_META[binding];
  const pages = Math.max(0, Math.round(totalPhysicalPages));
  const issues: PrintSpecIssue[] = [];

  if (grid.isFold) {
    return {
      bindingLabel: '无料折页',
      isFold: true,
      trimWidthMm: grid.trimWidthMm,
      trimHeightMm: grid.trimHeightMm,
      sheetWidthMm: +(style.paper.foldSheetMm?.width ?? 297) + grid.bleedMm * 2,
      sheetHeightMm: grid.sheetHeightMm,
      bleedNote: `整张展开四周固定 ${grid.bleedMm}mm 出血`,
      totalPages: pages,
      estimatedSpineMm: 0,
      padPagesNeeded: 0,
      issues,
    };
  }

  let padPagesNeeded = 0;

  if (binding === 'saddle-stitch') {
    const rem = pages % 4;
    if (rem !== 0) {
      padPagesNeeded = 4 - rem;
      issues.push({
        code: 'PRINT-SADDLE-MULT4',
        severity: 'error',
        title: `骑马钉页数需为 4 的倍数（当前 ${pages}P）`,
        detail: `还差 ${padPagesNeeded} 页，请增减内容或在送印时补 ${padPagesNeeded} 页空白页。`,
      });
    }
    if (pages > 64) {
      issues.push({
        code: 'PRINT-SADDLE-MAX64',
        severity: 'error',
        title: `骑马钉超过 64P 上限（当前 ${pages}P）`,
        detail: '超过 64P 装订易翘起或被印厂拒印，建议改用「无线胶装」或「锁线胶装」。',
      });
    }
  } else if (binding === 'perfect') {
    if (pages % 2 !== 0) {
      padPagesNeeded = 1;
      issues.push({
        code: 'PRINT-PERFECT-EVEN',
        severity: 'warning',
        title: `胶装总页数为单数（当前 ${pages}P）`,
        detail: '内页为双面印刷，送印前通常会在末尾补 1 页空白尾页凑成偶数页。',
      });
    }
    if (pages > 0 && pages < 24) {
      issues.push({
        code: 'PRINT-PERFECT-THIN',
        severity: 'warning',
        title: `页数偏少（当前 ${pages}P）`,
        detail: '低于 24P 时书脊较薄，无线胶装不易上胶，薄本更推荐「骑马钉」。',
      });
    }
  } else {
    const rem = pages % 8;
    if (rem !== 0) {
      padPagesNeeded = 8 - rem;
      issues.push({
        code: 'PRINT-SEWN-SIGNATURE',
        severity: 'warning',
        title: `${meta.label}建议按 8P/16P 成帖（当前 ${pages}P）`,
        detail: `距下一个 8P 整帖差 ${padPagesNeeded} 页，具体是否需补空白页请以印厂工艺单为准。`,
      });
    }
  }

  const spine = binding === 'saddle-stitch'
    ? 0
    : estimateSpineMm(pages + padPagesNeeded, style.paper.paperType, style.paper.paperWeightGsm);

  const bleedNote =
    binding === 'saddle-stitch'
      ? `三边固定 ${grid.bleedMm}mm 出血（中缝无出血）`
      : `四周固定 ${grid.bleedMm}mm 出血`;

  return {
    bindingLabel: meta.label,
    isFold: false,
    trimWidthMm: grid.trimWidthMm,
    trimHeightMm: grid.trimHeightMm,
    sheetWidthMm: grid.sheetWidthMm,
    sheetHeightMm: grid.sheetHeightMm,
    bleedNote,
    totalPages: pages,
    estimatedSpineMm: spine,
    padPagesNeeded,
    issues,
  };
}
