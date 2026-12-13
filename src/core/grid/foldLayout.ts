import type { BookStyle, FoldKind } from '../schema/types';

export interface FoldPanelSpec {
  index: number;
  widthMm: number;
  label: string;
  role: 'front' | 'back' | 'tuck' | 'body';
}

export interface FoldSideLayout {
  foldKind: FoldKind;
  isFront: boolean;
  sideLabel: string;
  sheetWidthMm: number;
  sheetHeightMm: number;
  panels: FoldPanelSpec[];
  /** 从成品左边算起的每条折痕 X 坐标（mm），用于画布折痕线与 PDF 出血区折痕标记 */
  creaseOffsetsMm: number[];
}

/**
 * 纯函数无料折页几何与正反面拼版计算器：
 * - accordion（等宽风琴折 / 对折小册子）：各折等宽；2折标出封底/封面与内页左/右，3–6折标出正反面顺序。
 * - tri-roll（包心三折页 / 卷折）：内折面自动缩窄 3mm（如 A4 297mm -> 97 + 100 + 100mm），
 *   正面（外侧）= [内折面 97mm | 封底 100mm | 封面 100mm]，
 *   反面（内侧）= [内页 P1 100mm | 内页 P2 100mm | 内页 P3 97mm]，确保正反折痕精确重合不鼓包。
 */
export function computeFoldSideLayout(style: BookStyle, sideIndex: number): FoldSideLayout {
  const sheetW = style.paper.foldSheetMm?.width ?? 297;
  const sheetH = style.paper.foldSheetMm?.height ?? 210;
  const foldKind: FoldKind = style.paper.foldKind === 'tri-roll' ? 'tri-roll' : 'accordion';
  const isFront = sideIndex % 2 === 0;

  if (foldKind === 'tri-roll') {
    const tuckDelta = 3;
    const outerW = +((sheetW + tuckDelta) / 3).toFixed(1);
    const innerW = +(sheetW - outerW * 2).toFixed(1);
    const panels: FoldPanelSpec[] = isFront
      ? [
          { index: 0, widthMm: innerW, label: '内折面', role: 'tuck' },
          { index: 1, widthMm: outerW, label: '封底', role: 'back' },
          { index: 2, widthMm: outerW, label: '封面', role: 'front' },
        ]
      : [
          { index: 0, widthMm: outerW, label: '内页 P1', role: 'body' },
          { index: 1, widthMm: outerW, label: '内页 P2', role: 'body' },
          { index: 2, widthMm: innerW, label: '内页 P3', role: 'body' },
        ];
    return {
      foldKind,
      isFront,
      sideLabel: isFront ? '正面（外侧：内折 | 封底 | 封面）' : '反面（内侧：P1 | P2 | P3）',
      sheetWidthMm: sheetW,
      sheetHeightMm: sheetH,
      panels,
      creaseOffsetsMm: [panels[0].widthMm, +(panels[0].widthMm + panels[1].widthMm).toFixed(1)],
    };
  }

  const count = Math.max(2, Math.min(6, style.paper.foldPanels ?? 3));
  const panelW = +(sheetW / count).toFixed(1);
  const panels: FoldPanelSpec[] = Array.from({ length: count }, (_, i) => {
    if (count === 2) {
      return isFront
        ? { index: i, widthMm: panelW, label: i === 0 ? '封底' : '封面', role: i === 0 ? 'back' : 'front' }
        : { index: i, widthMm: panelW, label: i === 0 ? '内页左' : '内页右', role: 'body' };
    }
    return {
      index: i,
      widthMm: panelW,
      label: isFront && i === 0 && style.paper.foldReserveCoverSide ? '封面（第 1 折）' : `${isFront ? '正面' : '反面'}第 ${i + 1} 折`,
      role: isFront && i === 0 && style.paper.foldReserveCoverSide ? 'front' : 'body',
    };
  });
  const creaseOffsetsMm: number[] = [];
  for (let i = 1; i < count; i++) {
    creaseOffsetsMm.push(+(panelW * i).toFixed(1));
  }
  return {
    foldKind,
    isFront,
    sideLabel:
      count === 2
        ? isFront
          ? '正面（封底 | 封面）'
          : '反面（内页左 | 内页右）'
        : isFront
          ? `正面（等宽风琴 ${count} 折）`
          : `反面（等宽风琴 ${count} 折）`,
    sheetWidthMm: sheetW,
    sheetHeightMm: sheetH,
    panels,
    creaseOffsetsMm,
  };
}
