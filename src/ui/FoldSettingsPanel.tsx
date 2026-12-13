import { Layers } from 'lucide-react';
import { computeFoldSideLayout } from '../core/grid/foldLayout';
import type { BookStyle, FoldKind } from '../core/schema/types';

interface Props {
  style: BookStyle;
  onUpdatePaper: (updater: (paper: BookStyle['paper']) => void) => void;
  onOpenDecorPanel?: () => void;
}

const SHEET_PRESETS = [
  { label: 'A4 横', width: 297, height: 210 },
  { label: 'B4 横', width: 364, height: 257 },
  { label: 'A3 横', width: 420, height: 297 },
] as const;

/**
 * 同人无料折页配置面板（独立弹窗双栏简洁布局，中性纸白配色）：
 * 1) 支持任意展开纸张尺寸（A4 / B4 / A3 / 自定义）动态计算各折宽度；
 * 2) 区分对折、等宽风琴折（Z字折）与包心三折页（内折面自动缩窄 3mm）；
 * 3) 支持「第 1 折留作封面」，背景铺底统一走「调装饰」图层逻辑（可自由拖拽、缩放、旋转、选页）。
 */
export function FoldSettingsPanel({
  style,
  onUpdatePaper,
  onOpenDecorPanel,
}: Props) {
  const foldKind: FoldKind = style.paper.foldKind === 'tri-roll' ? 'tri-roll' : 'accordion';
  const foldPanels = foldKind === 'tri-roll' ? 3 : (style.paper.foldPanels ?? 3);
  const sheetW = style.paper.foldSheetMm?.width ?? 297;
  const sheetH = style.paper.foldSheetMm?.height ?? 210;
  const frontLayout = computeFoldSideLayout(style, 0);
  const backLayout = computeFoldSideLayout(style, 1);

  // 按当前展开纸宽实时算出三种折法的单折参考宽，切 A4/B4/A3/自定义时同步更新
  const halfW = +(sheetW / 2).toFixed(1);
  const triEqW = +(sheetW / 3).toFixed(1);
  const triOuterW = +((sheetW + 3) / 3).toFixed(1);
  const triInnerW = +(sheetW - triOuterW * 2).toFixed(1);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
      {/* 左栏：折页工艺与纸张尺寸 */}
      <div className="space-y-3.5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-medium text-stone-800">1. 选择折页工艺</span>
            <span className="text-[10px] font-mono text-stone-400">固定 3mm 外出血</span>
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdatePaper((p) => {
                p.foldKind = 'accordion';
                p.foldPanels = 2;
              })
            }
            className={`w-full text-left px-3 py-2 rounded-lg border transition ${
              foldKind === 'accordion' && foldPanels === 2
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-stone-50 border-stone-200 text-stone-800 hover:border-stone-400'
            }`}
          >
            <div className="font-medium">对折小册子（2折 · {halfW} + {halfW}mm）</div>
            <div className="text-[10px] opacity-75 mt-0.5">正面：封底 | 封面 · 反面：内页左 | 内页右</div>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdatePaper((p) => {
                p.foldKind = 'accordion';
                p.foldPanels = 3;
              })
            }
            className={`w-full text-left px-3 py-2 rounded-lg border transition ${
              foldKind === 'accordion' && foldPanels === 3
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-stone-50 border-stone-200 text-stone-800 hover:border-stone-400'
            }`}
          >
            <div className="font-medium">等宽风琴折（Z字3折 · {triEqW} × 3mm）</div>
            <div className="text-[10px] opacity-75 mt-0.5">各折等宽，适合顺读无料或 2–6 折展示折页</div>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdatePaper((p) => {
                p.foldKind = 'tri-roll';
                p.foldPanels = 3;
              })
            }
            className={`w-full text-left px-3 py-2 rounded-lg border transition ${
              foldKind === 'tri-roll'
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-stone-50 border-stone-200 text-stone-800 hover:border-stone-400'
            }`}
          >
            <div className="font-medium">
              包心三折页（卷折 · {triInnerW} + {triOuterW} + {triOuterW}mm）
            </div>
            <div className="text-[10px] opacity-75 mt-0.5">内折面自动缩窄 3mm 防鼓包 · 正反折痕镜像对齐</div>
          </button>
        </div>

        {/* 纸张尺寸与风琴折数 */}
        <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-stone-700">2. 展开纸张尺寸</span>
            <div className="flex items-center gap-1">
              {SHEET_PRESETS.map((preset) => {
                const active = sheetW === preset.width && sheetH === preset.height;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      onUpdatePaper((p) => {
                        p.foldSheetMm = { width: preset.width, height: preset.height };
                      })
                    }
                    className={`px-2 py-0.5 rounded text-[11px] border transition ${
                      active
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white border-stone-200 text-stone-600 hover:border-stone-400'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded border border-stone-200">
              <span className="text-stone-400 shrink-0">展开宽</span>
              <input
                type="number"
                min={120}
                max={600}
                value={sheetW}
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
              <span className="text-stone-400 text-[10px]">mm</span>
            </label>
            <label className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded border border-stone-200">
              <span className="text-stone-400 shrink-0">纸高</span>
              <input
                type="number"
                min={90}
                max={420}
                value={sheetH}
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
              <span className="text-stone-400 text-[10px]">mm</span>
            </label>
          </div>

          {foldKind === 'accordion' && (
            <div className="flex items-center justify-between pt-1 border-t border-stone-200/80">
              <span className="text-stone-600">风琴折数</span>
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
                        : 'bg-white border-stone-200 text-stone-700 hover:border-stone-400'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 右栏：正反面比例示意图 + 封面预留开关 + 满幅铺底图 */}
      <div className="space-y-3.5">
        {/* 正反面比例示意图 */}
        <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-3 space-y-2.5">
          <div className="font-medium text-stone-800">3. 正反折面比例示意图（含 3mm 折痕刻度）</div>
          {[
            { title: '正面（外侧）', layout: frontLayout },
            { title: '反面（内侧）', layout: backLayout },
          ].map(({ title, layout }) => (
            <div key={title} className="space-y-1">
              <div className="text-[10px] text-stone-500">{title}</div>
              <div
                className="grid gap-0.5 rounded overflow-hidden border border-stone-300 bg-stone-300"
                style={{ gridTemplateColumns: layout.panels.map((p) => `${p.widthMm}fr`).join(' ') }}
              >
                {layout.panels.map((panel) => (
                  <div
                    key={panel.index}
                    className={`py-2 px-1 text-center ${
                      panel.role === 'front'
                        ? 'bg-stone-900 text-white'
                        : panel.role === 'back' || panel.role === 'tuck'
                          ? 'bg-stone-100 text-stone-800'
                          : 'bg-white text-stone-700'
                    }`}
                  >
                    <div className="text-[10px] font-medium truncate">{panel.label}</div>
                    <div className="text-[9px] font-mono opacity-75">{panel.widthMm}mm</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* 第 1 折留作封面开关：只空出整张纸的 1/N（第 1 折），正文从第 2 折起排 */}
        <label className="flex items-start gap-2.5 rounded-lg border border-stone-200 bg-white p-3 cursor-pointer hover:border-stone-400 transition">
          <input
            type="checkbox"
            checked={style.paper.foldReserveCoverSide === true}
            onChange={(e) =>
              onUpdatePaper((p) => {
                p.foldReserveCoverSide = e.target.checked;
              })
            }
            className="mt-0.5 accent-stone-900"
          />
          <div>
            <div className="font-medium text-stone-800">第 1 折留作封面（正文从第 2 折起排）</div>
            <div className="text-[11px] text-stone-500 mt-0.5 leading-relaxed">
              开启后只空出第 1 个折面（整张纸的 1/{foldPanels}）放封面，第一章正文直接从同一张纸的第 2 折开始排，不浪费整页。
            </div>
          </div>
        </label>

        {/* 背景铺底图与装饰图统一入口 */}
        <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-3 space-y-2">
          <div className="font-medium text-stone-800">4. 背景铺底与装饰图（统一图层逻辑）</div>
          <p className="text-[11px] text-stone-500 leading-relaxed">
            背景铺底图与装饰图共用同一套图层系统：支持在画布内自由拖动位置、拉角点缩放（最大 450mm 满幅）、旋转、调透明度与按页型筛选。
          </p>
          {onOpenDecorPanel && (
            <button
              type="button"
              onClick={onOpenDecorPanel}
              className="w-full py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-stone-800 font-medium flex items-center justify-center gap-1.5 transition"
            >
              <Layers className="w-3.5 h-3.5" />
              前往「背景与装饰图」导入 / 调整 →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
