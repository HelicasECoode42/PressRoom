import { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type {
  BookProject,
  ColophonConfig,
  ColophonLayout,
  ColophonPlacement,
  ContentBlock,
} from '../core/schema/types';
import { buildFrontMatterSlots } from '../core/grid/pageViews';
import {
  colophonUsesTocVerso,
  createDefaultColophon,
  extractIllustratorsFromBlocks,
} from '../core/print/colophon';

interface Props {
  open: boolean;
  book: BookProject;
  blocksMap: Record<string, ContentBlock[]>;
  onUpdateColophon: (patch: Partial<ColophonConfig>) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const LAYOUT_OPTIONS: Array<{ id: ColophonLayout; label: string; desc: string }> = [
  { id: 'minimal', label: '素净双列', desc: '居中对齐，留白克制' },
  { id: 'ruled', label: '细线声明', desc: '横线分隔底部声明' },
  { id: 'sidebar', label: '左竖线信息栏', desc: '左侧细竖线，紧凑利落' },
];

export function ColophonModal({
  open,
  book,
  blocksMap,
  onUpdateColophon,
  onClose,
  onNotify,
}: Props) {
  const [draft, setDraft] = useState<ColophonConfig>(() =>
    book.colophon ?? createDefaultColophon(book, blocksMap),
  );

  const illustrators = useMemo(
    () => extractIllustratorsFromBlocks(blocksMap),
    [blocksMap],
  );

  useEffect(() => {
    if (!open) return;
    setDraft(book.colophon ?? createDefaultColophon(book, blocksMap));
  }, [open, book, blocksMap]);

  if (!open) return null;

  const updateRow = (idx: number, field: 'label' | 'value', val: string) => {
    setDraft((prev) => ({
      ...prev,
      rows: prev.rows.map((r, i) => (i === idx ? { ...r, [field]: val } : r)),
    }));
  };

  const addRow = () => {
    setDraft((prev) => ({
      ...prev,
      rows: [...prev.rows, { label: '', value: '' }],
    }));
  };

  const removeRow = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      rows: prev.rows.filter((_, i) => i !== idx),
    }));
  };

  const syncIllustrators = () => {
    if (illustrators.length === 0) return;
    const joined = illustrators.join(' / ');
    setDraft((prev) => {
      const idx = prev.rows.findIndex((r) => /插图|插画|画师|G图/i.test(r.label));
      if (idx >= 0) {
        return {
          ...prev,
          rows: prev.rows.map((r, i) => (i === idx ? { ...r, value: joined } : r)),
        };
      }
      return {
        ...prev,
        rows: [...prev.rows, { label: '插图', value: joined }],
      };
    });
    onNotify(`已从本书插图同步 ${illustrators.length} 位画师署名`);
  };

  const handleSave = () => {
    onUpdateColophon({
      ...draft,
      heading: draft.heading.trim(),
      subtitle: draft.subtitle?.trim() || '',
      notice: draft.notice.trim(),
      rows: draft.rows.filter((r) => r.label.trim() || r.value.trim()),
    });
    onNotify(draft.enabled ? '已保存刊本信息 / Staff 页（预览与 PDF 同步）' : '已隐藏刊本信息 / Staff 页');
    onClose();
  };

  const usesTocVerso = colophonUsesTocVerso(book.style.toc, draft, false);
  const colophonVersoPage = usesTocVerso
    ? buildFrontMatterSlots(book.style.toc, draft, false).find((s) => s.kind === 'colophon')?.pageNumber
    : undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col max-h-[86vh]">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">刊本信息 / Staff 页</h2>
            <p className="text-[11px] text-stone-500 mt-0.5">
              原作、配对、插图、封设等标准同人本信息表；留空行自动隐藏，预览与 PDF 1:1 同步。
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-stone-100 text-stone-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="flex items-center justify-between p-2.5 rounded-lg bg-stone-50 border border-stone-200">
            <label className="flex items-center gap-2 font-medium text-stone-800 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => setDraft((d) => ({ ...d, enabled: e.target.checked }))}
                className="accent-stone-900"
              />
              <span>启用刊本信息 / Staff 页</span>
            </label>
            <select
              aria-label="Staff 页放置位置"
              value={draft.placement}
              onChange={(e) =>
                setDraft((d) => ({ ...d, placement: e.target.value as ColophonPlacement }))
              }
              className="px-2 py-1 rounded border border-stone-200 bg-white text-[11px]"
            >
              <option value="toc-verso">
                {book.style.toc.enabled && book.style.toc.versoBlank
                  ? '目录背面（取代留白页）'
                  : '正文前独立前页'}
              </option>
              <option value="back-matter">全书最末（版权页）</option>
            </select>
          </div>

          {draft.enabled && usesTocVerso && colophonVersoPage !== undefined && (
            <div className="text-[11px] text-stone-500 -mt-2 px-1">
              当前将直接排在目录背面（p.{colophonVersoPage}），不增加额外页数，也不影响第一章从奇数右页起排。
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5">
            {LAYOUT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDraft((d) => ({ ...d, layout: opt.id }))}
                className={`p-2 rounded-lg border text-left transition ${
                  draft.layout === opt.id
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                }`}
              >
                <div className="font-medium">{opt.label}</div>
                <div className={`text-[10px] mt-0.5 ${draft.layout === opt.id ? 'text-stone-300' : 'text-stone-500'}`}>
                  {opt.desc}
                </div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 p-2.5 rounded-lg bg-stone-50 border border-stone-200">
            <div>
              <span className="text-[11px] text-stone-500 block mb-1">页面垂直位置</span>
              <div className="grid grid-cols-3 gap-1">
                {([
                  ['top', '偏上'],
                  ['center', '居中'],
                  ['bottom', '偏下'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, verticalAlign: val }))}
                    className={`py-1 rounded border text-[11px] transition ${
                      (draft.verticalAlign ?? 'center') === val
                        ? 'bg-stone-900 text-white border-stone-900 font-medium'
                        : 'bg-white text-stone-600 border-stone-200 hover:bg-stone-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-stone-500">条目字号</span>
                <span className="font-mono text-stone-700">
                  {(draft.fontSizePt ?? Math.max(8, book.style.roles.quote.fontSizePt)).toFixed(1)} pt
                </span>
              </div>
              <input
                type="range"
                min={7}
                max={13}
                step={0.5}
                value={draft.fontSizePt ?? Math.max(8, book.style.roles.quote.fontSizePt)}
                onChange={(e) => setDraft((d) => ({ ...d, fontSizePt: Number(e.target.value) }))}
                className="w-full studio-range"
              />
              <div className="text-[10px] text-stone-400 mt-0.5">
                字体与颜色跟随右侧「文字角色 → 引文 / AO3档案」
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-stone-500 block mb-1">页标题（留空则纯列表无标题）</span>
              <input
                type="text"
                value={draft.heading}
                onChange={(e) => setDraft((d) => ({ ...d, heading: e.target.value }))}
                placeholder="如 刊本信息 / 制作，留空隐藏"
                className="w-full px-2.5 py-1.5 rounded border border-stone-200 bg-white"
              />
            </label>
            <label className="block">
              <span className="text-stone-500 block mb-1">英文小标（可选）</span>
              <input
                type="text"
                value={draft.subtitle ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, subtitle: e.target.value }))}
                placeholder="如 STAFF / INFO，留空隐藏"
                className="w-full px-2.5 py-1.5 rounded border border-stone-200 bg-white"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-stone-700">信息条目（留空内容自动不显示）</span>
              <div className="flex items-center gap-2">
                {illustrators.length > 0 && (
                  <button
                    type="button"
                    onClick={syncIllustrators}
                    title={`检测到本书插图画师：${illustrators.join('、')}`}
                    className="px-2 py-0.5 rounded border border-stone-300 bg-stone-50 hover:bg-stone-100 text-[11px] text-stone-700 flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>同步插图画师 ({illustrators.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={addRow}
                  className="px-2 py-0.5 rounded border border-stone-300 bg-white hover:bg-stone-50 text-[11px] text-stone-700 flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" />
                  <span>加一行</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
              {draft.rows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={row.label}
                    onChange={(e) => updateRow(idx, 'label', e.target.value)}
                    placeholder="职务"
                    className="w-20 shrink-0 px-2 py-1 rounded border border-stone-200 bg-stone-50 focus:bg-white"
                  />
                  <input
                    type="text"
                    value={row.value}
                    onChange={(e) => updateRow(idx, 'value', e.target.value)}
                    placeholder="填写内容（留空则隐藏此行）"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-stone-200 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(idx)}
                    title="删除此行"
                    className="p-1 rounded text-stone-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="text-stone-500 block mb-1">底部声明（可选，留空不显示）</span>
            <textarea
              rows={2}
              value={draft.notice}
              onChange={(e) => setDraft((d) => ({ ...d, notice: e.target.value }))}
              placeholder="如：仅作同好交流使用，禁止二传二改与商业翻印。"
              className="w-full px-2.5 py-1.5 rounded border border-stone-200 bg-white leading-relaxed resize-y"
            />
          </label>
        </div>

        <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
