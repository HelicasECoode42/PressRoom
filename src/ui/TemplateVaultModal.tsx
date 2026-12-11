import { useState } from 'react';
import { Download, Save, Star, Upload, X } from 'lucide-react';
import { usePressStore } from '../app/usePressStore';
import type { TemplateApplySlices } from '../core/schema/types';
import { exportTemplateJson, importTemplateFromFile } from '../infra/exporters';

interface Props {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function TemplateVaultModal({ open, onClose, onNotify }: Props) {
  const {
    templates,
    saveCurrentAsTemplate,
    toggleTemplateFavorite,
    importTemplate,
    applyTemplate,
  } = usePressStore();

  const [filter, setFilter] = useState<'all' | 'favorite' | 'user' | 'imported'>('all');
  const [saveName, setSaveName] = useState('');
  const [slices, setSlices] = useState<TemplateApplySlices>({
    paperAndMargins: true,
    rolesAndFonts: true,
    headerFooterAndBreak: true,
    decorLayers: true,
  });

  if (!open) return null;

  const filtered = templates
    .filter((t) => {
      if (filter === 'favorite') return t.favorite;
      if (filter === 'user') return t.source === 'user-created';
      if (filter === 'imported') return t.source === 'imported';
      return true;
    })
    .sort((a, b) => Number(b.favorite) - Number(a.favorite));

  const handleSave = async () => {
    const name = saveName.trim() || `我的模板 ${templates.length + 1}`;
    await saveCurrentAsTemplate(name, ['自定义']);
    setSaveName('');
    onNotify(`已保存模板「${name}」并加入收藏`);
  };

  const handleUpload = async (file?: File) => {
    if (!file) return;
    try {
      const tpl = await importTemplateFromFile(file);
      await importTemplate(tpl);
      onNotify(`已导入模板「${tpl.name}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入模板失败');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">模板库 · 自定义保存、收藏与分享</h2>
            <p className="text-xs text-stone-500 mt-0.5">导出模板会自动物理剥离正文稿件，仅分享版式参数，安全无隐私泄露。</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-stone-100 text-stone-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 另存当前样式 + 导入模板包 */}
        <div className="px-5 py-3 bg-stone-50 border-b border-stone-200 flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="给当前排版起个模板名..."
            className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded border border-stone-300 bg-white"
          />
          <button
            onClick={handleSave}
            className="px-3 py-1.5 rounded-md bg-stone-900 text-white font-medium hover:bg-stone-800 flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            存为我的模板
          </button>
          <label className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 cursor-pointer font-medium flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5" />
            导入 .press-template.json
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => void handleUpload(e.target.files?.[0])}
            />
          </label>
        </div>

        {/* 局部套用勾选栏 */}
        <div className="px-5 py-2.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1">
            {([
              ['all', '全部'],
              ['favorite', '已收藏'],
              ['user', '我创建的'],
              ['imported', '已导入'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`px-2.5 py-1 rounded-full transition ${
                  filter === k ? 'bg-stone-900 text-white font-medium' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-stone-600">
            <span className="text-stone-400">套用范围：</span>
            {([
              ['paperAndMargins', '版心'],
              ['rolesAndFonts', '字体角色'],
              ['headerFooterAndBreak', '眉脚转场'],
              ['decorLayers', '装饰母版'],
            ] as const).map(([k, lbl]) => (
              <label key={k} className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={slices[k]}
                  onChange={(e) => setSlices((s) => ({ ...s, [k]: e.target.checked }))}
                  className="accent-stone-900"
                />
                <span>{lbl}</span>
              </label>
            ))}
          </div>
        </div>

        {/* 模板卡片网格 */}
        <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {filtered.map((tpl) => (
            <div
              key={tpl.id}
              className="p-3.5 rounded-lg border border-stone-200 hover:border-stone-400 transition flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-stone-900">{tpl.name}</div>
                  <div className="text-stone-500 mt-0.5">
                    {tpl.source === 'builtin' ? '官方内置' : tpl.source === 'user-created' ? '我创建的' : '外部导入'}
                    {' · '}
                    {tpl.styleSnapshot.paper.size.toUpperCase()} · {tpl.styleSnapshot.roles.body.fontSizePt}pt
                  </div>
                </div>
                <button
                  onClick={() => void toggleTemplateFavorite(tpl.id)}
                  title={tpl.favorite ? '取消收藏' : '收藏模板'}
                  className={`p-1 rounded ${tpl.favorite ? 'text-amber-500' : 'text-stone-300 hover:text-stone-500'}`}
                >
                  <Star className="w-4 h-4" fill={tpl.favorite ? 'currentColor' : 'none'} />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100">
                <button
                  onClick={() => exportTemplateJson(tpl)}
                  className="px-2.5 py-1 rounded border border-stone-200 hover:bg-stone-100 text-stone-600 flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  导出分享
                </button>
                <button
                  onClick={() => {
                    applyTemplate(tpl.id, slices);
                    onNotify(`已按所选范围套用模板「${tpl.name}」`);
                    onClose();
                  }}
                  className="px-3 py-1 rounded bg-stone-900 text-white font-medium hover:bg-stone-800"
                >
                  套用到当前书
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
