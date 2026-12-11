import { useState, type DragEvent } from 'react';
import { ClipboardPaste, FileText, FileUp, X } from 'lucide-react';
import { splitMarkdownToChapters } from '../core/text/textCleaner';
import { parseManuscriptFiles, type ImportedChapterPayload } from '../infra/parsers';

interface Props {
  open: boolean;
  onClose: () => void;
  onConfirmImport: (chapters: ImportedChapterPayload[], replaceExisting: boolean) => Promise<void>;
}

export function ImportModal({ open, onClose, onConfirmImport }: Props) {
  const [tab, setTab] = useState<'files' | 'paste'>('files');
  const [dragging, setDragging] = useState(false);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('新篇章');
  const [pasteText, setPasteText] = useState('');
  const [preview, setPreview] = useState<ImportedChapterPayload[]>([]);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleFiles = async (files: FileList | File[]) => {
    setError('');
    try {
      const parsed = await parseManuscriptFiles(files);
      setPreview(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : '解析文件失败');
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleParsePaste = () => {
    if (!pasteText.trim()) {
      setError('请先粘贴正文内容');
      return;
    }
    setError('');
    const split = splitMarkdownToChapters(pasteText, pasteTitle.trim() || '新篇章');
    setPreview(
      split.map((ch) => ({
        title: ch.title,
        blocks: ch.blocks,
        wordCount: ch.blocks.reduce((acc, b) => acc + b.raw.replace(/\s+/g, '').length, 0),
      })),
    );
  };

  const handleConfirm = async () => {
    let target = preview;
    if (tab === 'paste' && target.length === 0 && pasteText.trim()) {
      const split = splitMarkdownToChapters(pasteText, pasteTitle.trim() || '新篇章');
      target = split.map((ch) => ({
        title: ch.title,
        blocks: ch.blocks,
        wordCount: ch.blocks.reduce((acc, b) => acc + b.raw.replace(/\s+/g, '').length, 0),
      }));
    }
    if (target.length === 0) {
      setError('请先选择文件或粘贴文稿');
      return;
    }
    await onConfirmImport(target, replaceExisting);
    setPreview([]);
    setPasteText('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-xl bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">导入稿件（支持自动拆章与多篇合并）</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              支持 .md / .txt（自动兼容 GBK 与 UTF-8）/ .docx，或直接从 WPS / 石墨 / LOFTER 粘贴。
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-stone-100 text-stone-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 flex items-center gap-2 text-xs">
          <button
            onClick={() => setTab('files')}
            className={`px-3 py-1.5 rounded-md font-medium flex items-center gap-1.5 ${
              tab === 'files' ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
            }`}
          >
            <FileUp className="w-3.5 h-3.5" />
            上传 / 拖入文件
          </button>
          <button
            onClick={() => setTab('paste')}
            className={`px-3 py-1.5 rounded-md font-medium flex items-center gap-1.5 ${
              tab === 'paste' ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
            }`}
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            直接粘贴正文
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {tab === 'files' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`p-7 rounded-xl border-2 border-dashed text-center transition space-y-2.5 ${
                dragging ? 'border-stone-900 bg-stone-100' : 'border-stone-300 bg-stone-50'
              }`}
            >
              <FileText className="w-7 h-7 mx-auto text-stone-400" />
              <div className="font-medium text-stone-800">把多个 .md / .txt / .docx 文件拖到这里</div>
              <div className="text-stone-500">单文件内含「# 标题」或「第X章」会自动拆分成独立章节</div>
              <label className="inline-block px-4 py-1.5 rounded-md bg-stone-900 text-white font-medium cursor-pointer hover:bg-stone-800">
                选择本地文件
                <input
                  type="file"
                  multiple
                  accept=".md,.markdown,.txt,.docx"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) void handleFiles(e.target.files);
                  }}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <span className="text-stone-500 shrink-0">默认篇名</span>
                <input
                  type="text"
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded border border-stone-300 bg-white"
                />
                <button
                  onClick={handleParsePaste}
                  className="px-3 py-1.5 rounded border border-stone-300 hover:bg-stone-100 font-medium"
                >
                  预览拆章
                </button>
              </div>
              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'直接粘贴你的小说正文...\n用 # 标题 或 第X章 自动拆章，用 ---- 自动识别为场景转场符'}
                className="w-full p-3 rounded-lg border border-stone-300 bg-stone-50 focus:bg-white focus:outline-none focus:border-stone-900 leading-relaxed"
              />
            </div>
          )}

          {error && <div className="p-2.5 rounded bg-red-50 border border-red-200 text-red-700">{error}</div>}

          {preview.length > 0 && (
            <div className="p-3 rounded-lg border border-stone-200 bg-stone-50 space-y-2">
              <div className="font-medium text-stone-800">
                已识别 {preview.length} 篇章节（共 {preview.reduce((s, c) => s + c.wordCount, 0)} 字）：
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {preview.map((ch, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded bg-white border border-stone-200"
                  >
                    <span className="font-medium truncate">
                      {idx + 1}. {ch.title}
                    </span>
                    <span className="font-mono text-stone-500 shrink-0">
                      {ch.blocks.length} 块 · {ch.wordCount} 字
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={!replaceExisting}
                onChange={() => setReplaceExisting(false)}
                className="accent-stone-900"
              />
              <span>追加到当前书末尾</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={replaceExisting}
                onChange={() => setReplaceExisting(true)}
                className="accent-stone-900"
              />
              <span>替换当前书全部篇章</span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100"
            >
              取消
            </button>
            <button
              onClick={() => void handleConfirm()}
              className="px-4 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
            >
              确认导入
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
