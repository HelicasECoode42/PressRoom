import { useState, type DragEvent } from 'react';
import { ClipboardPaste, FileText, FileUp, X } from 'lucide-react';
import { splitMarkdownToChapters } from '../core/text/textCleaner';
import { countBodyWords } from '../core/text/wordCount';
import { parseManuscriptFiles, type ImportedChapterPayload } from '../infra/parsers';
import { ConfirmDialog } from './ConfirmDialog';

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
  const [filePreview, setFilePreview] = useState<ImportedChapterPayload[]>([]);
  const [pastePreview, setPastePreview] = useState<ImportedChapterPayload[]>([]);
  const preview = tab === 'paste' ? pastePreview : filePreview;
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  // Word / 记事本导出的 TXT 常常在段落中间硬换行，默认按"折行"处理，避免一段被拆成几十段
  const [joinHardWraps, setJoinHardWraps] = useState(true);
  const [askReplace, setAskReplace] = useState(false);
  const [lastFiles, setLastFiles] = useState<File[] | null>(null);

  if (!open) return null;

  const handleFiles = async (files: FileList | File[]) => {
    setError('');
    const list = Array.from(files);
    setLastFiles(list);
    try {
      const parsed = await parseManuscriptFiles(list, { joinHardWraps });
      setFilePreview(parsed);
    } catch (err) {
      setFilePreview([]);
      setError(err instanceof Error ? err.message : '解析文件失败');
    }
  };

  const toggleJoinHardWraps = (next: boolean) => {
    setJoinHardWraps(next);
    setPastePreview([]);
    if (lastFiles && lastFiles.length > 0) {
      void (async () => {
        try {
          setFilePreview(await parseManuscriptFiles(lastFiles, { joinHardWraps: next }));
        } catch (err) {
          setError(err instanceof Error ? err.message : '解析文件失败');
        }
      })();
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
    const split = splitMarkdownToChapters(pasteText, pasteTitle.trim() || '新篇章', { joinHardWraps });
    setPastePreview(
      split.map((ch) => ({
        title: ch.title,
        blocks: ch.blocks,
        wordCount: countBodyWords(ch.blocks),
      })),
    );
  };

  const resolveTarget = (): ImportedChapterPayload[] => {
    if (tab === 'paste' && pastePreview.length === 0 && pasteText.trim()) {
      return splitMarkdownToChapters(pasteText, pasteTitle.trim() || '新篇章', { joinHardWraps }).map(
        (ch) => ({ title: ch.title, blocks: ch.blocks, wordCount: countBodyWords(ch.blocks) }),
      );
    }
    return preview;
  };

  const runImport = async (target: ImportedChapterPayload[]) => {
    setImporting(true);
    setError('');
    try {
      await onConfirmImport(target, replaceExisting);
      setFilePreview([]);
      setPastePreview([]);
      setPasteText('');
      setLastFiles(null);
      setAskReplace(false);
      onClose();
    } catch (err) {
      setError(`导入失败：${err instanceof Error ? err.message : '无法保存到书架'}`);
    } finally {
      setImporting(false);
    }
  };

  const handleConfirm = async () => {
    const target = resolveTarget();
    if (target.length === 0) {
      setError('请先选择文件或粘贴文稿');
      return;
    }
    // 替换全部篇章会清掉现有所有章节，先让用户确认一次
    if (replaceExisting) {
      setAskReplace(true);
      return;
    }
    await runImport(target);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-xl bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">导入稿件（支持自动拆章与多篇合并）</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              支持 .md / .txt / .docx，以及 AO3 官方 Download → .html / .epub（锁文同样免登录本地直导）。
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-stone-100 text-stone-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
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
          <label className="flex items-center gap-1.5 cursor-pointer text-stone-600">
            <input
              type="checkbox"
              checked={joinHardWraps}
              onChange={(event) => toggleJoinHardWraps(event.target.checked)}
              className="accent-stone-900"
            />
            <span title="Word / 记事本导出的 TXT 常在段落中间硬换行；勾选后会把这些折行接回同一段">把单个换行当作折行（诗歌请关掉）</span>
          </label>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-[11px] text-stone-600 leading-relaxed">
            <span className="font-medium text-stone-800">当前支持的 Markdown：</span>
            块级 <code className="px-1 bg-white rounded border border-stone-200"># 章</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">## 小节</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">&gt; 引用</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">---</code>（转场）；
            行内 <code className="px-1 bg-white rounded border border-stone-200">**加粗**</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">*斜体*</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">==高亮==</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">~~删除线~~</code>{' '}
            <code className="px-1 bg-white rounded border border-stone-200">[^1]</code>（脚注占位）。
          </div>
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
              <div className="font-medium text-stone-800">把 .md / .txt / .docx / AO3 .html / .epub 拖到这里</div>
              <div className="text-stone-500">AO3 作品页点右上角 Download → HTML 或 EPUB，即可保留多章节、摘要与斜体/加粗</div>
              <label className="inline-block px-4 py-1.5 rounded-md bg-stone-900 text-white font-medium cursor-pointer hover:bg-stone-800">
                选择本地文件
                <input
                  type="file"
                  multiple
                  accept=".md,.markdown,.txt,.docx,.html,.htm,.epub"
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
                  onChange={(e) => { setPasteTitle(e.target.value); setPastePreview([]); }}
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
                onChange={(e) => { setPasteText(e.target.value); setPastePreview([]); }}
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
              disabled={importing}
              className="px-4 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 font-medium"
            >
              确认导入
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={askReplace}
        title="替换当前书全部篇章？"
        message={`这会清空当前书的 ${preview.length || '全部'} 个篇章，只保留本次导入的内容。\n章节标题、作者署名和字数会一并重置，且无法通过「撤销」恢复。`}
        confirmLabel="确认替换"
        danger
        onCancel={() => setAskReplace(false)}
        onConfirm={() => {
          const target = resolveTarget();
          setAskReplace(false);
          if (target.length > 0) void runImport(target);
        }}
      />
    </div>
  );
}
