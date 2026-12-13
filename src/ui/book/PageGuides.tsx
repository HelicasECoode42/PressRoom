import type { GridMetrics } from '../../core/grid/gridCalculator';
import type { BookStyle } from '../../core/schema/types';

interface Props {
  style: BookStyle;
  grid: GridMetrics;
  mm: number;
  isRight: boolean;
  insideBleedMm: number;
  outsideBleedMm: number;
}

export function PageGuides({ style, grid, mm, isRight, insideBleedMm, outsideBleedMm }: Props) {
  const binding = style.paper.binding;
  const isSaddle = binding === 'saddle-stitch';
  const bleedPx = +(grid.bleedMm * mm).toFixed(2);
  const insideBleedPx = +(insideBleedMm * mm).toFixed(2);

  const boxL = +((isRight ? insideBleedMm + style.margins.insideMm : outsideBleedMm + style.margins.outsideMm) * mm).toFixed(2);
  const boxR = +((isRight ? outsideBleedMm + style.margins.outsideMm : insideBleedMm + style.margins.insideMm) * mm).toFixed(2);
  const boxT = +((grid.bleedMm + style.margins.topMm) * mm).toFixed(2);
  const boxB = +((grid.bleedMm + style.margins.bottomMm) * mm).toFixed(2);

  if (grid.isFold) {
    return <div className="absolute border border-sky-500/60 pointer-events-none z-30"
      style={{ top: boxT, bottom: boxB, left: boxL, right: boxR }} />;
  }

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
}
