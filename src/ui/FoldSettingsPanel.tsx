import { computeFoldSideLayout } from '../core/grid/foldLayout';
import type { BookStyle, FoldKind } from '../core/schema/types';

interface Props {
  style: BookStyle;
  onUpdatePaper: (updater: (paper: BookStyle['paper']) => void) => void;
}

/**
 * 同人无料折页设置面板（高内聚组件）：
 * 明确区分 A4 对折、等宽风琴折（Z字折）与包心三折页（卷折 97+100+100mm）。
 */
export function FoldSettingsPanel({ style, onUpdatePaper }: Props) {
  const foldKind: FoldKind = style.paper.foldKind === 'tri-roll' ? 'tri-roll' : 'accordion';
  const foldPanels = foldKind === 'tri-roll' ? 3 : (style.paper.foldPanels ?? 3);
  const frontLayout = computeFoldSideLayout(style, 0);
  const backLayout = computeFoldSideLayout(style, 1);

  return (
    <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-amber-900 font-medium">同人无料折页方案</span>
        <span className="text-[10px] font-mono text-amber-800/80">固定 3mm 外出血</span>
      </div>

      {/* 一键常用预设 */}
      <div className="grid grid-cols-1 gap-1.5">
        <button
          type="button"
          onClick={() =>
            onUpdatePaper((p) => {
              p.foldKind = 'accordion';
              p.foldPanels = 2;
              p.foldSheetMm = { width: 297, height: 210 };
            })
          }
          className={`text-left px-2.5 py-1.5 rounded border text-[11px] transition ${
            foldKind === 'accordion' && foldPanels === 2
              ? 'bg-stone-900 text-white border-stone-900 font-medium'
              : 'bg-white border-amber-200 text-stone-700 hover:border-stone-500'
          }`}
        >
          <div>A4 对折小册子（2折 · 148.5+148.5mm）</div>
          <div className="text-[10px] opacity-75">正面：封底 | 封面 · 反面：内页左 | 内页右</div>
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdatePaper((p) => {
              p.foldKind = 'accordion';
              p.foldPanels = 3;
              p.foldSheetMm = { width: 297, height: 210 };
            })
          }
          className={`text-left px-2.5 py-1.5 rounded border text-[11px] transition ${
            foldKind === 'accordion' && foldPanels === 3
              ? 'bg-stone-900 text-white border-stone-900 font-medium'
              : 'bg-white border-amber-200 text-stone-700 hover:border-stone-500'
          }`}
        >
          <div>A4 等宽风琴折（Z字3折 · 99+99+99mm）</div>
          <div className="text-[10px] opacity-75">各折等宽，适合顺读无料与展示折页</div>
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdatePaper((p) => {
              p.foldKind = 'tri-roll';
              p.foldPanels = 3;
              p.foldSheetMm = { width: 297, height: 210 };
            })
          }
          className={`text-left px-2.5 py-1.5 rounded border text-[11px] transition ${
            foldKind === 'tri-roll'
              ? 'bg-stone-900 text-white border-stone-900 font-medium'
              : 'bg-white border-amber-200 text-stone-700 hover:border-stone-500'
          }`}
        >
          <div>A4 包心三折页（卷折 · 97+100+100mm）</div>
          <div className="text-[10px] opacity-75">内折面自动缩窄 3mm 防鼓包 · 标注正反拼版顺序</div>
        </button>
      </div>

      {/* 实测尺寸示意图 */}
      <div className="rounded bg-white/90 border border-amber-200/80 p-2 text-[10px] space-y-1 text-stone-700">
        <div className="font-medium text-amber-950">正反面折面宽度（印厂折痕参考）：</div>
        <div className="font-mono">
          正面：{frontLayout.panels.map((p) => `${p.label}(${p.widthMm})`).join(' | ')}
        </div>
        <div className="font-mono text-stone-500">
          反面：{backLayout.panels.map((p) => `${p.label}(${p.widthMm})`).join(' | ')}
        </div>
      </div>

      {foldKind === 'accordion' && (
        <div className="flex items-center justify-between">
          <span className="text-amber-900/80 text-[11px]">风琴折数</span>
          <div className="flex items-center gap-1">
            {[2, 3, 4, 5, 6].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() =>
                  onUpdatePaper((p) => {
                    p.foldPanels = n;
                  })
                }
                className={`w-6 h-6 rounded text-[11px] font-mono border transition ${
                  foldPanels === n
                    ? 'bg-stone-900 text-white border-stone-900 font-medium'
                    : 'bg-white border-amber-200 text-stone-700 hover:border-stone-500'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-amber-900/80 shrink-0">展开纸张</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onUpdatePaper((p) => {
                p.foldSheetMm = { width: 297, height: 210 };
              })
            }
            className="px-1.5 py-0.5 rounded bg-white border border-amber-200 hover:border-stone-600"
          >
            A4横
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdatePaper((p) => {
                p.foldSheetMm = { width: 420, height: 297 };
              })
            }
            className="px-1.5 py-0.5 rounded bg-white border border-amber-200 hover:border-stone-600"
          >
            A3横
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <label className="flex items-center gap-1 bg-white px-2 py-1 rounded border border-amber-200">
          <span className="text-stone-400">展开宽</span>
          <input
            type="number"
            min={120}
            max={600}
            value={style.paper.foldSheetMm?.width ?? 297}
            onChange={(e) =>
              onUpdatePaper((p) => {
                p.foldSheetMm = {
                  width: Math.max(120, Number(e.target.value) || 297),
                  height: p.foldSheetMm?.height ?? 210,
                };
              })
            }
            className="w-full min-w-0 font-mono text-right outline-none"
          />
        </label>
        <label className="flex items-center gap-1 bg-white px-2 py-1 rounded border border-amber-200">
          <span className="text-stone-400">纸高</span>
          <input
            type="number"
            min={90}
            max={420}
            value={style.paper.foldSheetMm?.height ?? 210}
            onChange={(e) =>
              onUpdatePaper((p) => {
                p.foldSheetMm = {
                  width: p.foldSheetMm?.width ?? 297,
                  height: Math.max(90, Number(e.target.value) || 210),
                };
              })
            }
            className="w-full min-w-0 font-mono text-right outline-none"
          />
        </label>
      </div>
    </div>
  );
}
