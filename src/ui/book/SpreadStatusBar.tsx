import type { GridMetrics } from '../../core/grid/gridCalculator';

interface Props {
  safeSpread: number;
  totalSpreads: number;
  totalPhysicalPages: number;
  grid: GridMetrics;
  readoutLabel: string;
  onSpreadChange: (nextSpread: number, trigger?: 'pointer' | 'keyboard') => void;
}

export function SpreadStatusBar({
  safeSpread,
  totalSpreads,
  totalPhysicalPages,
  grid,
  readoutLabel,
  onSpreadChange,
}: Props) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2.5 text-[11px] text-stone-500">
      <div className="flex items-center gap-2">
        <input
          type="range"
          aria-label="拖动快速翻页"
          min={0}
          max={Math.max(0, totalSpreads - 1)}
          step={1}
          value={safeSpread}
          disabled={totalSpreads <= 1}
          onChange={(e) => onSpreadChange(Number(e.target.value), 'pointer')}
          className="w-28 sm:w-36 studio-range cursor-pointer disabled:opacity-40"
        />
        <span className="font-mono text-stone-600 tabular-nums">
          {safeSpread + 1} / {Math.max(1, totalSpreads)}
        </span>
      </div>
      <span className="text-stone-300">|</span>
      <span className="font-mono text-stone-800">{readoutLabel}</span>
      <span className="text-stone-300">·</span>
      <span>
        {grid.isFold
          ? `单折 ${grid.trimWidthMm}×${grid.trimHeightMm}mm`
          : `${grid.trimWidthMm}×${grid.trimHeightMm}mm (+${grid.bleedMm}mm出血)`}
        {' '}· {grid.columns === 2 ? '双栏' : '单栏'}版心 {grid.typeBoxWidthMm}mm · 约 {grid.charsPerLine} 字/行 · 共 {totalPhysicalPages} 页
      </span>
    </div>
  );
}
