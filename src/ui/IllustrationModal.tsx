import { useEffect, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { ContentBlock } from '../core/schema/types';

export interface IllustrationDraft {
  file?: File;
  assetId?: string;
  fullPage: boolean;
  widthPercent: number;
  caption: string;
  artist: string;
  position: 'start' | 'end';
}

interface Props {
  open: boolean;
  chapterTitle: string;
  editingBlock?: ContentBlock | null;
  insertAnchorLabel?: string;
  previewUrl?: string;
  onClose: () => void;
  onSubmit: (draft: IllustrationDraft) => Promise<void>;
}

export function IllustrationModal({
  open,
  chapterTitle,
  editingBlock,
  insertAnchorLabel,
  previewUrl,
  onClose,
  onSubmit,
}: Props) {
  const [file, setFile] = useState<File | undefined>(undefined);
  const [localPreview, setLocalPreview] = useState<string>('');
  const [fullPage, setFullPage] = useState(true);
  const [widthPercent, setWidthPercent] = useState(92);
  const [caption, setCaption] = useState('');
  const [artist, setArtist] = useState('');
  const [position, setPosition] = useState<'start' | 'end'>('end');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setFile(undefined);
    setLocalPreview('');
    setError('');
    if (editingBlock) {
      setFullPage(editingBlock.fullPage ?? false);
      setWidthPercent(editingBlock.widthPercent ?? (editingBlock.fullPage ? 92 : 80));
      setCaption(editingBlock.caption ?? '');
      setArtist(editingBlock.artist ?? '');
    } else {
      setFullPage(true);
      setWidthPercent(92);
      setCaption('');
      setArtist('');
      setPosition('end');
    }
  }, [open, editingBlock]);

  useEffect(() => {
    if (!file) {
      setLocalPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setLocalPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!open) return null;

  const shownUrl = localPreview || previewUrl || '';

  const handleSave = async () => {
    if (!file && !editingBlock?.assetId) {
      setError('请先选择一张插图图片');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        file,
        assetId: editingBlock?.assetId,
        fullPage,
        widthPercent,
        caption: caption.trim(),
        artist: artist.trim(),
        position,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存插图失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="px-4 py-3 border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">
              {editingBlock ? '编辑插图' : '插入插图 / 独立插图页'}
            </h2>
            <p className="text-[11px] text-stone-500 mt-0.5 truncate max-w-[300px]">
              所属章节：{chapterTitle}
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-stone-100 text-stone-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          <label className="block rounded-lg border-2 border-dashed border-stone-300 bg-stone-50 hover:bg-stone-100/80 transition cursor-pointer p-3 text-center">
            {shownUrl ? (
              <img
                src={shownUrl}
                alt="插图预览"
                className="mx-auto max-h-40 object-contain rounded"
              />
            ) : (
              <div className="py-4 text-stone-500 flex flex-col items-center gap-1.5">
                <ImagePlus className="w-6 h-6 text-stone-400" />
                <span className="font-medium text-stone-700">点击选择 PNG / JPG / WebP 插图</span>
                <span className="text-[11px]">支持轻小说整页插画或赠图，原图写入 PDF</span>
              </div>
            )}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) {
                  setFile(picked);
                  setError('');
                }
              }}
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFullPage(true);
                setWidthPercent((w) => (w < 85 ? 92 : w));
              }}
              className={`px-2.5 py-2 rounded-lg border text-left transition ${
                fullPage
                  ? 'border-stone-900 bg-stone-900 text-white'
                  : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
              }`}
            >
              <div className="font-medium">轻小说独立插图页</div>
              <div className={`text-[10px] mt-0.5 ${fullPage ? 'text-stone-300' : 'text-stone-500'}`}>
                独占一页 · 无页眉页码
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setFullPage(false);
                setWidthPercent((w) => (w > 88 ? 80 : w));
              }}
              className={`px-2.5 py-2 rounded-lg border text-left transition ${
                !fullPage
                  ? 'border-stone-900 bg-stone-900 text-white'
                  : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
              }`}
            >
              <div className="font-medium">文内随行插图</div>
              <div className={`text-[10px] mt-0.5 ${!fullPage ? 'text-stone-300' : 'text-stone-500'}`}>
                嵌在段落间随正文排布
              </div>
            </button>
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <span className="text-stone-500">画面占版心宽度</span>
              <span className="font-mono">{widthPercent}%</span>
            </div>
            <input
              type="range"
              min={40}
              max={100}
              step={2}
              value={widthPercent}
              onChange={(e) => setWidthPercent(Number(e.target.value))}
              className="w-full studio-range"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-stone-500 block mb-1">图注（可选）</span>
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="留空不显示"
                className="w-full px-2.5 py-1.5 rounded border border-stone-200 bg-white"
              />
            </label>
            <label className="block">
              <span className="text-stone-500 block mb-1">画师署名（可选）</span>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="如 @画师名，留空隐藏"
                className="w-full px-2.5 py-1.5 rounded border border-stone-200 bg-white"
              />
            </label>
          </div>

          {!editingBlock && (
            insertAnchorLabel ? (
              <div className="px-2.5 py-1.5 rounded-md bg-stone-50 border border-stone-200 text-[11px] text-stone-600">
                <span className="text-stone-400">插入位置：</span>
                <span className="font-medium text-stone-800">{insertAnchorLabel}</span>
              </div>
            ) : (
              <div className="flex items-center justify-between pt-1">
                <span className="text-stone-500">插入位置</span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="radio"
                      checked={position === 'start'}
                      onChange={() => setPosition('start')}
                      className="accent-stone-900"
                    />
                    <span>本章开头</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="radio"
                      checked={position === 'end'}
                      onChange={() => setPosition('end')}
                      className="accent-stone-900"
                    />
                    <span>本章末尾</span>
                  </label>
                </div>
              </div>
            )
          )}

          {error && (
            <div className="p-2 rounded bg-red-50 border border-red-200 text-red-700">{error}</div>
          )}
        </div>

        <div className="px-4 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium disabled:opacity-50"
          >
            {saving ? '保存中…' : editingBlock ? '保存修改' : '插入插图'}
          </button>
        </div>
      </div>
    </div>
  );
}
