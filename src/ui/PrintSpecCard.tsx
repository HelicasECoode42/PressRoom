import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronRight, Ruler } from 'lucide-react';
import {
  PAPER_TYPE_LABELS,
  PAPER_WEIGHT_OPTIONS,
  type PrintSpecSummary,
} from '../core/print/printSpec';
import type { BookStyle } from '../core/schema/types';
import { EASE_OUT } from './motion';

interface Props {
  paper: BookStyle['paper'];
  spec: PrintSpecSummary;
  onChangePaperType: (paperType: BookStyle['paper']['paperType']) => void;
  onChangePaperWeight: (weight: BookStyle['paper']['paperWeightGsm']) => void;
  onChangeSheetThickness?: (value: number | undefined) => void;
  onChangeTrailingBlanks?: (count: number) => void;
  onOpenCoverPreview?: () => void;
}

/**
 * 紧凑折叠式送印规格与书脊预估卡片（默认折叠不占右侧栏高度，有印厂红/黄告警时直接在摘要行提示）。
 */
export function PrintSpecCard({
  paper,
  spec,
  onChangePaperType,
  onChangePaperWeight,
  onChangeSheetThickness,
  onChangeTrailingBlanks,
  onOpenCoverPreview,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const trailingBlanks = Math.max(0, Math.min(8, paper.trailingBlankPages ?? 0));
  const hasError = spec.issues.some((i) => i.severity === 'error');
  const hasWarn = spec.issues.length > 0;

  return (
    <div className="rounded-lg bg-stone-50 border border-stone-200 overflow-hidden">
      {/* 紧凑摘要行：点击展开纸张克重与详细出血/补页设置 */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-stone-100/70 transition"
      >
        <div className="min-w-0 flex items-center gap-1.5">
          <ChevronRight
            className="w-3.5 h-3.5 text-stone-400 shrink-0 transition-transform duration-300"
            style={{
              transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
              transitionTimingFunction: EASE_OUT,
            }}
          />
          <Ruler className="w-3.5 h-3.5 text-stone-500 shrink-0" />
          <span className="font-medium text-stone-800 truncate">送印规格</span>
          <span className="font-mono text-[10px] text-stone-500 shrink-0">
            {spec.totalPages}P · {spec.estimatedSpineMm > 0 ? `脊${spec.estimatedSpineMm}mm` : '无脊'}
          </span>
        </div>
        <span className="shrink-0 flex items-center gap-1">
          {hasWarn ? (
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                hasError ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {spec.issues.length} 项提醒
            </span>
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          )}
        </span>
      </button>

      {/* 即使折叠状态，骑马钉/胶装差页时也直接露出 1 行一键补页，不藏核心操作 */}
      {!expanded && !spec.isFold && spec.padPagesNeeded > 0 && onChangeTrailingBlanks && (
        <div className="px-2.5 pb-2 flex items-center justify-between gap-2 text-[11px]">
          <span className={hasError ? 'text-red-700 truncate' : 'text-amber-800 truncate'}>
            {spec.issues[0]?.title}
          </span>
          {trailingBlanks + spec.padPagesNeeded <= 8 && (
            <button
              type="button"
              onClick={() => onChangeTrailingBlanks(trailingBlanks + spec.padPagesNeeded)}
              className="shrink-0 px-2 py-0.5 rounded bg-stone-900 text-white hover:bg-stone-800 text-[10px] font-medium"
            >
              一键补 {spec.padPagesNeeded} 页
            </button>
          )}
        </div>
      )}

      {/* 展开详情区：复用仓库 EASE_OUT 曲线做平滑网格高度与淡入过渡 */}
      <div
        className="grid transition-[grid-template-rows,opacity] duration-300"
        style={{
          gridTemplateRows: expanded ? '1fr' : '0fr',
          opacity: expanded ? 1 : 0,
          transitionTimingFunction: EASE_OUT,
        }}
      >
        <div className="overflow-hidden">
        <div className="px-2.5 pb-2.5 pt-1 border-t border-stone-200/80 space-y-2">
          {!spec.isFold && onChangeSheetThickness && (
            <label className="flex items-center justify-between gap-2 text-[11px] text-stone-600">
              单张纸厚度 mm（选填）
              <input type="number" min={0.01} max={1} step={0.001}
                key={paper.sheetThicknessMm ?? 'auto'} defaultValue={paper.sheetThicknessMm ?? ''} placeholder="自动"
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (!e.target.value) onChangeSheetThickness(undefined);
                  else if (Number.isFinite(v) && v >= 0.01 && v <= 1) onChangeSheetThickness(v);
                  else e.target.value = String(paper.sheetThicknessMm ?? '');
                }} className="w-20 rounded border border-stone-200 bg-white px-2 py-1" />
            </label>
          )}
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

          <div className="text-[11px] bg-white rounded border border-stone-200 p-2 space-y-1">
            <div className="flex justify-between">
              <span className="text-stone-400">成品 / 含出血</span>
              <span className="font-mono text-stone-800">
                {spec.trimWidthMm}×{spec.trimHeightMm} / {spec.sheetWidthMm}×{spec.sheetHeightMm}mm
              </span>
            </div>
            <div className="text-[10px] text-stone-500">
              {spec.bleedNote}（书脊厚度以印厂实测纸厚为准）
            </div>
          </div>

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

          {!spec.isFold && onChangeTrailingBlanks && (
            <div className="flex items-center justify-between gap-2 bg-white rounded border border-stone-200 px-2 py-1 text-[11px]">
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
        </div>
        </div>
      </div>

      {/* 封面三视图入口始终常显，方便一键打开 */}
      {!spec.isFold && onOpenCoverPreview && (
        <div className="px-2.5 pb-2">
          <button
            type="button"
            data-tour="cover"
            onClick={onOpenCoverPreview}
            className="w-full py-1 rounded border border-stone-300 bg-white hover:bg-stone-100 text-[11px] font-medium text-stone-800 transition"
          >
            封面裁切 &amp; 成书三视图预览 →
          </button>
        </div>
      )}
    </div>
  );
}
