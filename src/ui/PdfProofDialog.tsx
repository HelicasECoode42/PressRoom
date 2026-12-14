import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { Download } from 'lucide-react';
import { triggerBlobDownload } from '../infra/exporters';
import { EASE_OUT, getMotionDuration, prefersReducedMotion } from './motion';

function Sheet({ pdf, number }: { pdf: PDFDocumentProxy; number: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const target = canvas.current!;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void pdf.getPage(number).then(async page => {
      if (cancelled) return;
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2200 / Math.max(size.width, size.height) });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      const task = page.render({ canvas: target, viewport });
      stop = () => task.cancel();
      await task.promise;
      if (!cancelled) target.dataset.rendered = String(number);
    }).catch(err => { if (!cancelled) setError(String(err)); });
    return () => { cancelled = true; stop?.(); };
  }, [pdf, number]);
  return error ? <p role="alert">{error}</p> :
    <canvas ref={canvas} aria-label={`PDF 第 ${number} 页`} className="min-w-0 max-h-full max-w-full object-contain" />;
}

interface Props {
  blob: Blob;
  filename: string;
  close: () => void;
  onPageCount: (count: number) => void;
  draftPages?: number;
  initialPage: number;
}

export function PdfProofDialog({ blob, filename, close, onPageCount, draftPages, initialPage }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [error, setError] = useState('');
  const [page, setPage] = useState(initialPage);
  const [paired, setPaired] = useState(false);
  const [original, setOriginal] = useState(false);

  useEffect(() => {
    const el = dialog.current!;
    const source = URL.createObjectURL(blob);
    setUrl(source);
    el.showModal();
    const anim = el.animate(
      prefersReducedMotion()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.96)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
      { duration: getMotionDuration(420, 'pointer'), easing: EASE_OUT },
    );
    let cancelled = false;
    let destroy: (() => void) | undefined;
    void import('pdfjs-dist/legacy/build/pdf.mjs').then(async lib => {
      if (cancelled) return;
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
      const task = lib.getDocument({ url: source });
      destroy = () => { void task.destroy(); };
      const doc = await task.promise;
      if (!cancelled) {
        setPage(n => Math.min(n, doc.numPages));
        setPdf(doc);
        onPageCount(doc.numPages);
      }
    }).catch(err => { if (!cancelled) setError(String(err)); });
    return () => {
      cancelled = true;
      anim.cancel();
      destroy?.();
      el.close();
      URL.revokeObjectURL(source);
    };
  }, [blob, onPageCount]);

  const step = paired ? 2 : 1;
  const first = paired && page > 1 ? page - page % 2 : page;
  const last = paired && first > 1 ? Math.min(first + 1, pdf?.numPages ?? 1) : first;
  const move = (delta: number) => {
    if (!pdf) return;
    setPage(Math.min(pdf.numPages, Math.max(1, delta > 0 ? last + 1 : first - step)));
  };
  return (
    <dialog ref={dialog} aria-labelledby="pdf-proof-title" onCancel={close}
      onKeyDown={e => {
        if (original || e.target instanceof HTMLInputElement) return;
        if (e.key === 'ArrowLeft') move(-1);
        if (e.key === 'ArrowRight') move(1);
      }}
      className="m-auto h-[94dvh] w-[min(96vw,80rem)] max-w-none overflow-hidden rounded-xl bg-white p-0 text-stone-900 shadow-xl backdrop:bg-black/50">
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-4 py-3 text-sm">
          <div>
            <h2 id="pdf-proof-title" className="font-semibold">送印校样</h2>
            <p className="text-xs text-stone-600">含出血 · 预览和下载使用同一份 PDF</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {url && <a href={url} target="_blank" rel="noopener">新标签页查看原件</a>}
            <button onClick={() => setOriginal(!original)}>{original ? '逐页查看' : '原生阅读器'}</button>
            <button onClick={() => triggerBlobDownload(blob, filename)} className="flex items-center gap-1 rounded bg-stone-900 px-3 py-1.5 text-white">
              <Download className="size-4" /> 下载此校样 PDF
            </button>
            <button onClick={close}>返回编辑</button>
          </div>
        </header>
        {original ? <iframe src={url} title="送印 PDF 校样" className="min-h-0 w-full flex-1" /> : <>
          <div className="flex min-h-0 flex-1 items-center justify-center gap-1 bg-stone-200 p-3">
            {error ? <p role="alert">{error}</p> : !pdf ? '正在读取 PDF…' :
              Array.from({length: last - first + 1}, (_, i) => <Sheet key={first+i} number={first+i} pdf={pdf} />)}
          </div>
          {pdf && <nav aria-label="校样翻页" className="flex flex-wrap items-center justify-center gap-3 p-3 text-sm">
            <button disabled={first === 1} onClick={() => move(-1)}>上一页</button>
            <input aria-label="校样页码" type="number" min={1} max={pdf.numPages} value={page}
              onChange={e => setPage(Math.min(pdf.numPages, Math.max(1, Number(e.target.value))))}
              className="w-16 rounded border px-1 text-center" />
            <output aria-label="校样总页数">共 {pdf.numPages} 页</output>
            <button disabled={last === pdf.numPages} onClick={() => move(1)}>下一页</button>
            <button onClick={() => setPaired(!paired)}>{paired ? '单页' : '对页'}</button>
            {draftPages != null && draftPages !== pdf.numPages &&
              <span className="text-xs text-stone-600">编辑画布估计 {draftPages} 页，送印规格已按 PDF 更新</span>}
          </nav>}
        </>}
      </div>
    </dialog>
  );
}
