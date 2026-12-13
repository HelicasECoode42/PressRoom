import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { triggerBlobDownload } from '../infra/exporters';

export function PdfProofDialog({ blob, filename, close }: { blob: Blob; filename: string; close: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    dialog?.showModal();
    return () => {
      dialog?.close();
      URL.revokeObjectURL(objectUrl);
    };
  }, [blob]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="pdf-proof-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto h-[92dvh] w-[min(95vw,72rem)] max-w-none overflow-hidden rounded-xl bg-white p-0 text-stone-900 shadow-xl backdrop:bg-black/50"
    >
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-4 py-3">
          <div>
            <h2 id="pdf-proof-title" className="font-semibold">送印校样</h2>
            <p className="text-xs text-stone-600">这里显示含出血的成品 PDF。下载使用同一份文件。</p>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            {url && <a href={url} target="_blank" rel="noopener" className="rounded border border-stone-300 px-3 py-1.5">在新标签页看校样</a>}
            <button onClick={() => triggerBlobDownload(blob, filename)} className="flex items-center gap-1 rounded bg-stone-900 px-3 py-1.5 text-white">
              <Download className="size-4" /> 下载此校样 PDF
            </button>
            <button onClick={close} className="rounded border border-stone-300 px-3 py-1.5">返回编辑</button>
          </div>
        </header>
        {url && <iframe src={url} title="送印 PDF 校样" className="min-h-0 w-full flex-1 bg-stone-100" />}
      </div>
    </dialog>
  );
}
