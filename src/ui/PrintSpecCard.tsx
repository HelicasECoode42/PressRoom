import { AlertTriangle, CheckCircle2, Ruler } from 'lucide-react';
import {
  PAPER_TYPE_LABELS,
  PAPER_WEIGHT_OPTIONS,
  type PrintSpecSummary,
} from '../core/print/printSpec';
import type { BookStyle } from '../core/schema/types';

interface Props {
  paper: BookStyle['paper'];
  spec: PrintSpecSummary;
  onChangePaperType: (paperType: BookStyle['paper']['paperType']) => void;
  onChangePaperWeight: (weight: BookStyle['paper']['paperWeightGsm']) => void;
  onChangeTrailingBlanks?: (count: number) => void;
  onOpenCoverPreview?: () => void;
}

/**
 * 送印规格与书脊预估卡片（高内聚组件）：
 * 展示成品/含出血尺寸、纸张克重选择、预估书脊宽度及印厂装订页数硬性校验。
 */
export function PrintSpecCard({
  paper,
  spec,
  onChangePaperType,
  onChangePaperWeight,
  onChangeTrailingBlanks,
  onOpenCoverPreview,
}: Props) {
  const trailingBlanks = Math.max(0, Math.min(8, paper.trailingBlankPages ?? 0));
  return (
    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="font-medium text-stone-800 flex items-center gap-1.5">
          <Ruler className="w-3.5 h-3.5 text-stone-500" />
          送印规格与书脊预估
        </span>
        <span className="font-mono text-[10px] text-stone-500">{spec.bindingLabel}</span>
      </div>

      {!spec.isFold && (
        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label="内页纸张类型"
            value={paper.paperType}
            onChange={(e) => onChangePaperType(e.target.value as BookStyle['paper']['paperType'])}
            className="px-2 py-1 rounded border border-stone-200 bg-white text-[11px]"
          >
            {(Object.keys(PAPER_TYPE_LABELS) as BookStyle['paper']['paperType'][]).map((k) => (
              <option key={k} value={k}>
                {PAPER_TYPE_LABELS[k]}
              </option>
            ))}
          </select>
          <select
            aria-label="内页纸张克重"
            value={paper.paperWeightGsm}
            onChange={(e) =>
              onChangePaperWeight(Number(e.target.value) as BookStyle['paper']['paperWeightGsm'])
            }
            className="px-2 py-1 rounded border border-stone-200 bg-white text-[11px] font-mono"
          >
            {PAPER_WEIGHT_OPTIONS.map((g) => (
              <option key={g} value={g}>
                {g}g
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-white rounded border border-stone-200 p-2">
        <div>
          <div className="text-stone-400">成品 / 含出血</div>
          <div className="font-mono text-stone-800">
            {spec.trimWidthMm}×{spec.trimHeightMm} / {spec.sheetWidthMm}×{spec.sheetHeightMm}mm
          </div>
        </div>
        <div>
          <div className="text-stone-400">页数 / 预估书脊</div>
          <div className="font-mono text-stone-800">
            {spec.totalPages}P · {spec.estimatedSpineMm > 0 ? `约 ${spec.estimatedSpineMm}mm` : '无书脊'}
          </div>
        </div>
        <div className="col-span-2 text-[10px] text-stone-500 pt-1 border-t border-stone-100">
          {spec.bleedNote}（实际书脊厚度以印厂实测纸厚为准）
        </div>
      </div>

      {spec.issues.length === 0 ? (
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>当前页数与出血设置符合「{spec.bindingLabel}」送印规范</span>
        </div>
      ) : (
        <div className="space-y-1.5">
          {spec.issues.map((iss) => (
            <div
              key={iss.code}
              className={`rounded border px-2 py-1.5 text-[11px] flex items-start gap-1.5 ${
                iss.severity === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <div>
                <div className="font-medium">{iss.title}</div>
                <div className="opacity-85 mt-0.5">{iss.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!spec.isFold && onChangeTrailingBlanks && (
        <div className="flex items-center justify-between gap-2 bg-white rounded border border-stone-200 px-2 py-1.5 text-[11px]">
          <span className="text-stone-600">末尾空白补页</span>
          <div className="flex items-center gap-1.5">
            {spec.padPagesNeeded > 0 && trailingBlanks + spec.padPagesNeeded <= 8 && (
              <button
                type="button"
                onClick={() => onChangeTrailingBlanks(trailingBlanks + spec.padPagesNeeded)}
                className="px-2 py-0.5 rounded bg-stone-900 text-white hover:bg-stone-800 text-[10px] font-medium"
              >
                一键补 {spec.padPagesNeeded} 页
              </button>
            )}
            <button
              type="button"
              disabled={trailingBlanks <= 0}
              onClick={() => onChangeTrailingBlanks(Math.max(0, trailingBlanks - 1))}
              className="w-5 h-5 rounded border border-stone-200 text-stone-600 hover:bg-stone-100 disabled:opacity-35"
            >
              −
            </button>
            <span className="font-mono w-5 text-center text-stone-800">{trailingBlanks}</span>
            <button
              type="button"
              disabled={trailingBlanks >= 8}
              onClick={() => onChangeTrailingBlanks(Math.min(8, trailingBlanks + 1))}
              className="w-5 h-5 rounded border border-stone-200 text-stone-600 hover:bg-stone-100 disabled:opacity-35"
            >
              +
            </button>
          </div>
        </div>
      )}

      {!spec.isFold && onOpenCoverPreview && (
        <button
          type="button"
          data-tour="cover"
          onClick={onOpenCoverPreview}
          className="w-full py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-[11px] font-medium text-stone-800 transition"
        >
          打开封面裁切 &amp; 成书三视图预览 →
        </button>
      )}
    </div>
  );
}
