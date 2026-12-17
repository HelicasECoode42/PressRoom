import { useEffect, useRef, useState } from 'react';
import { BookOpen, Download, ImagePlus, Layers, RotateCcw, X } from 'lucide-react';
import type { PrintSpecSummary } from '../core/print/printSpec';
import { sanitizeFilename, sanitizeSvgMarkup } from '../core/schema/sanitize';
import type { BookProject, CoverMockupConfig } from '../core/schema/types';
import { db } from '../infra/db';
import { triggerBlobDownload } from '../infra/exporters';
import { ModalShell } from './ModalShell';
import { CoverRegion } from './CoverRegion';
import { coverGeometry, inferSpineMm } from '../core/cover/coverGeometry';
import { drawCoverPanel, inspectWhiteEdges } from '../infra/coverRenderer';
import { coverPixelCrops, exportCoverCrops, exportBookMockup } from '../infra/coverExports';
import type { CoverPanel } from '../core/cover/coverGeometry';

interface Props {
  open: boolean;
  book: BookProject;
  spec: PrintSpecSummary;
  onUpdateCover: (patch: Partial<CoverMockupConfig>) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_COVER: CoverMockupConfig = {
  mode: 'full-spread',
  bgColor: '#f4f1ea',
  spineColor: '#292524',
  showSpineText: true,
  spineTextColor: '#ffffff',
  spineTextSize: 10,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
};

const ALLOWED_IMAGE = /^image\/(png|jpeg|webp|gif|svg\+xml)$/;
const MAX_COVER_BYTES = 15 * 1024 * 1024;

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawCoverFit(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  zoom = 1,
  offX = 0,
  offY = 0,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  const baseScale = Math.max(dw / img.naturalWidth, dh / img.naturalHeight) * zoom;
  const rw = img.naturalWidth * baseScale;
  const rh = img.naturalHeight * baseScale;
  const cx = dx + (dw - rw) / 2 + (offX / 100) * dw;
  const cy = dy + (dh - rh) / 2 + (offY / 100) * dh;
  ctx.drawImage(img, cx, cy, rw, rh);
  ctx.restore();
}

/**
 * 轻量级封面导入、印厂裁切安全线与正/侧/反三视图 + 立体成书预览（高内聚低耦合组件）。
 * 不做复杂封面排版器，只帮同人作者核对画师封面图的出血裁切、预估书脊宽度与成书质感。
 */
export function CoverPreviewModal({ open, book, spec, onUpdateCover, onClose, onNotify }: Props) {
  const [tab, setTab] = useState<'triview' | 'crop'>('triview');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  const [spreadImage, setSpreadImage] = useState<HTMLImageElement>();
  const [whiteEdgeHint, setWhiteEdgeHint] = useState(false);
  const ownedUrlsRef = useRef<string[]>([]);

  const cover: CoverMockupConfig = { ...DEFAULT_COVER, ...book.cover };
  const spineTextValue = cover.spineText !== undefined ? cover.spineText : book.meta.title;
  const showSpineText = cover.showSpineText !== false && spineTextValue.trim().length > 0;
  const spineTextColor = cover.spineTextColor ?? '#ffffff';
  const spineTextSize = cover.spineTextSize ?? 10;
  const saddle = book.style.paper.binding === 'saddle-stitch';
  const trimW = spec.trimWidthMm;
  const trimH = spec.trimHeightMm;
  const bleed = cover.sourceBleedMm ?? 3;
  const sourceW = cover.sourceTrimWidthMm ?? trimW;
  const sourceH = cover.sourceTrimHeightMm ?? trimH;
  const spineMm = cover.mode === 'full-spread'
    ? (cover.sourceSpineMm ?? 0) : (cover.spineBgAssetId ? (cover.sourceSpineMm ?? spec.estimatedSpineMm) : 0);
  const targetSpineMm = saddle ? 0 : (cover.printerSpineMm ?? spec.estimatedSpineMm);
  const spreadTrimW = trimW * 2 + spineMm;
  const spreadBleedW = spreadTrimW + bleed * 2;
  const spreadBleedH = trimH + bleed * 2;
  const geometry = coverGeometry(sourceW, sourceH, spineMm, bleed);
  const drawing = {
    geometry, zoom: cover.zoom, offsetX: cover.offsetX, offsetY: cover.offsetY,
    background: cover.bgColor, spineBackground: cover.spineColor,
    spineText: showSpineText ? spineTextValue.trim() : undefined,
    spineTextColor, spineTextSize,
  };
  const wholeSpread = { x: 0, y: 0, width: geometry.width, height: geometry.height };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const rows = await db.assets.where('kind').equals('cover').toArray().catch(() => []);
      if (cancelled) return;
      for (const u of ownedUrlsRef.current.splice(0)) URL.revokeObjectURL(u);
      const map: Record<string, string> = {};
      for (const row of rows) {
        const u = URL.createObjectURL(row.blob);
        ownedUrlsRef.current.push(u);
        map[row.id] = u;
      }
      setUrls(map);
    })();
    return () => {
      cancelled = true;
      for (const u of ownedUrlsRef.current.splice(0)) URL.revokeObjectURL(u);
    };
  }, [open]);

  const frontUrl = cover.frontAssetId ? urls[cover.frontAssetId] : undefined;
  const backUrl = cover.backAssetId ? urls[cover.backAssetId] : undefined;
  const spineUrl = cover.spineBgAssetId ? urls[cover.spineBgAssetId] : undefined;
  const fullUrl = cover.fullSpreadAssetId ? urls[cover.fullSpreadAssetId] : undefined;
  useEffect(() => {
    let active = true;
    setSpreadImage(undefined);
    if (fullUrl) void loadImg(fullUrl).then((image) => {
      if (active) {
        setSpreadImage(image);
        setWhiteEdgeHint(inspectWhiteEdges(image));
      }
    }).catch(() => { if (active) onNotify('无法读取展开封面图'); });
    return () => { active = false; };
  }, [fullUrl]);

  const inferredSpine = spreadImage && spreadImage.src === fullUrl
    ? inferSpineMm(sourceW, sourceH, bleed, spreadImage.naturalWidth, spreadImage.naturalHeight) : undefined;
  useEffect(() => {
    if (!fullUrl || !spreadImage || spreadImage.src !== fullUrl || cover.sourceTrimWidthMm !== undefined) return;
    const inferred = inferSpineMm(sourceW, sourceH, bleed, spreadImage.naturalWidth, spreadImage.naturalHeight);
    onUpdateCover({
      sourceTrimWidthMm: trimW, sourceTrimHeightMm: trimH,
      ...(cover.sourceSpineMm === undefined && inferred !== undefined
        ? { sourceSpineMm: inferred, sourceSpineMethod: 'image' } : {}),
    });
  }, [fullUrl, spreadImage, cover.sourceTrimWidthMm, trimW, trimH, bleed, cover.sourceSpineMm, onUpdateCover]);

  const changeBleed = (value: number) => {
    if (!Number.isFinite(value) || value < 0 || value > 50) return;
    const inferred = spreadImage
      ? inferSpineMm(sourceW, sourceH, value, spreadImage.naturalWidth, spreadImage.naturalHeight) : undefined;
    onUpdateCover({
      sourceBleedMm: value,
      ...(cover.sourceSpineMethod !== 'manual'
        ? { sourceSpineMm: inferred, sourceSpineMethod: inferred === undefined ? undefined : 'image' } : {}),
    });
  };

  const handleUpload = async (
    slot: 'frontAssetId' | 'backAssetId' | 'spineBgAssetId' | 'fullSpreadAssetId',
    file?: File,
  ) => {
    if (!file) return;
    if (!ALLOWED_IMAGE.test(file.type) || file.size > MAX_COVER_BYTES) {
      onNotify('请上传 15MB 以内的 PNG / JPG / WebP / SVG 图片');
      return;
    }
    const safeBlob: Blob =
      file.type === 'image/svg+xml'
        ? new Blob([sanitizeSvgMarkup(await file.text())], { type: 'image/svg+xml' })
        : file;
    const objectUrl = URL.createObjectURL(safeBlob);
    try {
      const img = await loadImg(objectUrl);
      if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 40_000_000) {
        throw new Error('图片像素过高（上限 4000 万像素）');
      }
      const assetId = `cov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      await db.assets.put({
        id: assetId,
        name: file.name,
        mimeType: file.type || 'image/png',
        kind: 'cover',
        blob: safeBlob,
        width: img.naturalWidth,
        height: img.naturalHeight,
        createdAt: Date.now(),
      });
      ownedUrlsRef.current.push(objectUrl);
      setUrls((prev) => ({ ...prev, [assetId]: objectUrl }));
      if (slot === 'fullSpreadAssetId') {
        const inferred = inferSpineMm(trimW, trimH, bleed, img.naturalWidth, img.naturalHeight);
        onUpdateCover({
          [slot]: assetId, mode: 'full-spread',
          sourceTrimWidthMm: trimW, sourceTrimHeightMm: trimH,
          sourceSpineMm: inferred,
          sourceSpineMethod: inferred === undefined ? undefined : 'image',
        });
      } else {
        onUpdateCover({ [slot]: assetId });
      }
      onNotify('封面素材已存入本地工程');
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      onNotify(`导入失败：${err instanceof Error ? err.message : '无法读取图片'}`);
    }
  };

  const handleExportParts = async (panel?: CoverPanel) => {
    if (!spreadImage) return;
    setExporting(true);
    try {
      const crops = coverPixelCrops(geometry, spreadImage.naturalWidth, spreadImage.naturalHeight,
        cover.zoom, cover.offsetX, cover.offsetY, panel);
      await exportCoverCrops(book.meta.title, spreadImage, crops, panel);
      onNotify(panel ? '已导出原图裁切 PNG' : '已导出封面裁切 ZIP');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '裁切导出失败');
    } finally {
      setExporting(false);
    }
  };

  const handleExportMockup = async () => {
    if (!spreadImage) return;
    setExporting(true);
    try {
      await exportBookMockup(book.meta.title, { ...drawing, image: spreadImage });
      onNotify('已导出立体样机 PNG');
    } catch {
      onNotify('立体样机导出失败');
    } finally {
      setExporting(false);
    }
  };

  /** 导出高清三视图预览图 PNG（正面 + 书脊侧面 + 背面 + 规格标注） */
  const handleExportTriViewPng = async () => {
    setExporting(true);
    try {
      const pxPerMm = 4;
      const pad = 48;
      const gap = 36;
      const headerH = 64;
      const footerH = 44;
      const wFront = Math.round(trimW * pxPerMm);
      const wSpine = Math.round(spineMm * pxPerMm);
      const hBook = Math.round(trimH * pxPerMm);
      const canvas = document.createElement('canvas');
      canvas.width = pad * 2 + wFront * 2 + wSpine + gap * 2;
      canvas.height = pad * 2 + headerH + hBook + footerH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#f4f3ef';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#1c1b19';
      ctx.font = '600 24px "Source Han Serif SC", "Songti SC", serif';
      ctx.fillText(`《${book.meta.title}》成书三视图预览`, pad, pad + 26);
      ctx.fillStyle = '#57534e';
      ctx.font = '14px monospace';
      ctx.fillText(
        `${trimW}×${trimH}mm · ${spec.bindingLabel} · ${spec.totalPages}P · 画稿书脊 ${spineMm}mm · 展开含${bleed}mm出血 ${spreadBleedW}×${spreadBleedH}mm`,
        pad,
        pad + 50,
      );

      const y0 = pad + headerH;
      const xBack = pad;
      const xSpine = xBack + wFront + gap;
      const xFront = xSpine + wSpine + gap;

      const drawPanelBox = (x: number, w: number, bg: string, label: string) => {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.12)';
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = bg;
        ctx.fillRect(x, y0, w, hBook);
        ctx.restore();
        ctx.strokeStyle = 'rgba(0,0,0,0.12)';
        ctx.strokeRect(x, y0, w, hBook);
        ctx.fillStyle = '#57534e';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, x + w / 2, y0 + hBook + 26);
        ctx.textAlign = 'left';
      };

      drawPanelBox(xBack, wFront, cover.bgColor, `背面 · 封底 (${trimW}mm)`);
      drawPanelBox(xSpine, wSpine, cover.spineColor, `书脊 (${spec.estimatedSpineMm > 0 ? `${spec.estimatedSpineMm}mm` : '无脊'})`);
      drawPanelBox(xFront, wFront, cover.bgColor, `正面 · 封面 (${trimW}mm)`);

      if (cover.mode === 'full-spread' && fullUrl) {
        const img = spreadImage ?? await loadImg(fullUrl);
        for (const [panel, x, w] of [
          ['back', xBack, wFront], ['spine', xSpine, wSpine], ['front', xFront, wFront],
        ] as const) {
          ctx.save();
          ctx.translate(x, y0);
          drawCoverPanel(ctx, { ...drawing, image: img }, panel, w, hBook);
          ctx.restore();
        }
      } else {
        if (frontUrl) drawCoverFit(ctx, await loadImg(frontUrl), xFront, y0, wFront, hBook, cover.zoom, cover.offsetX, cover.offsetY);
        if (spineUrl) drawCoverFit(ctx, await loadImg(spineUrl), xSpine, y0, wSpine, hBook, 1, 0, 0);
        if (backUrl) drawCoverFit(ctx, await loadImg(backUrl), xBack, y0, wFront, hBook, cover.zoom, cover.offsetX, cover.offsetY);
      }

      // 在导出 PNG 的书脊上同步绘制竖排书脊文字
      if (showSpineText && cover.mode !== 'full-spread' && spineMm > 0) {
        const chars = Array.from(spineTextValue.trim());
        const fontPx = Math.max(11, Math.round(spineTextSize * 2.1));
        const step = Math.round(fontPx * 1.28);
        const totalH = chars.length * step;
        const startY = y0 + Math.max(24, (hBook - totalH) / 2) + fontPx * 0.8;
        ctx.save();
        ctx.beginPath();
        ctx.rect(xSpine, y0 + 12, wSpine, hBook - 24);
        ctx.clip();
        ctx.fillStyle = spineTextColor;
        ctx.font = `500 ${fontPx}px "Source Han Serif SC", "Songti SC", serif`;
        ctx.textAlign = 'center';
        chars.forEach((ch, idx) => {
          ctx.fillText(ch, xSpine + wSpine / 2, startY + idx * step);
        });
        ctx.restore();
        ctx.textAlign = 'left';
      }

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) {
        triggerBlobDownload(blob, `${sanitizeFilename(book.meta.title, 'book')}-triview.png`);
        onNotify('已导出成书三视图预览 PNG');
      }
    } catch {
      onNotify('导出三视图失败，请确认封面图片已加载完成');
    } finally {
      setExporting(false);
    }
  };

  const bleedPctX = (bleed / spreadBleedW) * 100;
  const bleedPctY = (bleed / spreadBleedH) * 100;
  const backEndPct = ((bleed + trimW) / spreadBleedW) * 100;
  const spineEndPct = ((bleed + trimW + spineMm) / spreadBleedW) * 100;
  const imgTransform = `scale(${cover.zoom}) translate(${cover.offsetX}%, ${cover.offsetY}%)`;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabel="封面裁切预估与成书三视图预览"
      backdropClassName="bg-black/45 backdrop-blur-[1px]"
      panelClassName="w-full max-w-5xl max-h-[92dvh] bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden text-xs"
    >
        <header className="px-5 py-3.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4" />
              封面裁切预估 &amp; 成书三视图预览
            </h2>
            <p className="text-[11px] text-stone-500 mt-0.5">
              不做复杂封面排版，只用于导入画师封面图、核对 3mm 出血裁切与 {spec.totalPages}P 预估书脊（{spec.estimatedSpineMm > 0 ? `约 ${spec.estimatedSpineMm}mm` : '骑马钉无书脊'}）。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportTriViewPng()}
              className="px-3 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-50 font-medium flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? '生成中…' : '导出三视图 PNG'}
            </button>
            {cover.mode === 'full-spread' && spreadImage && (
              <button type="button" disabled={exporting} onClick={() => void handleExportMockup()}
                className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-50">
                导出立体样机
              </button>
            )}
            <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-stone-100 text-stone-500">
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto">
          {/* 左侧控制栏：导入素材与缩放偏移 */}
          <aside className="w-full lg:w-72 border-b lg:border-b-0 lg:border-r border-stone-200 p-4 space-y-3.5 bg-stone-50/70 shrink-0">
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-stone-200/70">
              <button
                type="button"
                onClick={() => onUpdateCover({ mode: 'split' })}
                className={`py-1.5 rounded-md font-medium transition ${
                  cover.mode === 'split' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600'
                }`}
              >
                分面导入
              </button>
              <button
                type="button"
                onClick={() => onUpdateCover({ mode: 'full-spread' })}
                className={`py-1.5 rounded-md font-medium transition ${
                  cover.mode === 'full-spread' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600'
                }`}
              >
                整张展开图
              </button>
            </div>

            {cover.mode === 'split' ? (
              <div className="space-y-2">
                <label className="flex items-center justify-between px-2.5 py-2 rounded-lg border border-dashed border-stone-300 bg-white hover:bg-stone-50 cursor-pointer">
                  <span className="flex items-center gap-1.5 text-stone-700 font-medium">
                    <ImagePlus className="w-3.5 h-3.5" />
                    {frontUrl ? '更换正面封面图' : '导入正面封面图'}
                  </span>
                  <span className="text-[10px] text-stone-400">{frontUrl ? '已导入' : 'PNG/JPG'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUpload('frontAssetId', e.target.files?.[0])} />
                </label>

                <label className="flex items-center justify-between px-2.5 py-2 rounded-lg border border-dashed border-stone-300 bg-white hover:bg-stone-50 cursor-pointer">
                  <span className="flex items-center gap-1.5 text-stone-700 font-medium">
                    <ImagePlus className="w-3.5 h-3.5" />
                    {backUrl ? '更换背面封底图' : '导入背面封底图'}
                  </span>
                  <span className="text-[10px] text-stone-400">{backUrl ? '已导入' : '可选'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUpload('backAssetId', e.target.files?.[0])} />
                </label>

                <label className="flex items-center justify-between px-2.5 py-2 rounded-lg border border-dashed border-stone-300 bg-white hover:bg-stone-50 cursor-pointer">
                  <span className="flex items-center gap-1.5 text-stone-700 font-medium">
                    <Layers className="w-3.5 h-3.5" />
                    {spineUrl ? '更换书脊背景图' : '导入书脊背景图'}
                  </span>
                  <span className="text-[10px] text-stone-400">{spineUrl ? '已导入' : '可选'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUpload('spineBgAssetId', e.target.files?.[0])} />
                </label>
              </div>
            ) : (
              <label className="block px-3 py-3 rounded-lg border border-dashed border-stone-300 bg-white hover:bg-stone-50 cursor-pointer text-center space-y-1">
                <ImagePlus className="w-4 h-4 mx-auto text-stone-500" />
                <div className="font-medium text-stone-800">{fullUrl ? '更换全展开封面图' : '导入整张展开封面图'}</div>
                <div className="text-[10px] text-stone-500">左封底 + 中书脊 + 右封面（默认含 3mm 出血）</div>
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUpload('fullSpreadAssetId', e.target.files?.[0])} />
              </label>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between px-2 py-1.5 rounded border border-stone-200 bg-white">
                <span className="text-stone-500">底色</span>
                <input type="color" value={cover.bgColor} onChange={(e) => onUpdateCover({ bgColor: e.target.value })} className="w-5 h-5 border-0 bg-transparent cursor-pointer" />
              </label>
              <label className="flex items-center justify-between px-2 py-1.5 rounded border border-stone-200 bg-white">
                <span className="text-stone-500">书脊色</span>
                <input type="color" value={cover.spineColor} onChange={(e) => onUpdateCover({ spineColor: e.target.value })} className="w-5 h-5 border-0 bg-transparent cursor-pointer" />
              </label>
            </div>

            {cover.mode === 'full-spread' && (
              <div className="rounded-lg border border-stone-200 bg-white p-2.5 space-y-2">
                <div className="font-medium text-stone-800">画稿尺寸</div>
                <div className="text-[11px] text-stone-600">书籍预估厚度 {spec.estimatedSpineMm} mm</div>
                <div className="text-[11px] text-stone-600">目标书脊 {targetSpineMm} mm{ saddle ? '（骑马钉）' : ''}</div>
                <label className="flex items-center justify-between gap-2">
                  <span>原图单边出血（mm）</span>
                  <input type="number" min={0} max={50} step={0.25} value={bleed}
                    onChange={(e) => changeBleed(Number(e.target.value))}
                    className="w-16 rounded border border-stone-200 px-1.5 py-1" />
                </label>
                <label className="flex items-center justify-between gap-2">
                  <span>画稿书脊（mm）</span>
                  <input key={spineMm} type="number" min={0} max={500} step={0.01} defaultValue={spineMm}
                    onBlur={(e) => {
                      const value = Number(e.target.value);
                      if (e.target.value !== '' && Number.isFinite(value) && value >= 0 && value <= 500)
                        onUpdateCover({ sourceSpineMm: value, sourceSpineMethod: 'manual' });
                      else e.target.value = String(spineMm);
                    }} className="w-16 rounded border border-stone-200 px-1.5 py-1" />
                </label>
                <div className="text-[10px] text-stone-500">
                  {cover.sourceSpineMethod === 'manual' ? '手动指定' : cover.sourceSpineMethod === 'image' ? '按原图比例反推' : '暂用书籍预估值'}
                  {inferredSpine !== undefined && (
                    <button type="button" className="ml-2 underline"
                      onClick={() => onUpdateCover({ sourceSpineMm: inferredSpine, sourceSpineMethod: 'image' })}>
                      重新按原图计算
                    </button>
                  )}
                </div>
                <label className="flex items-center justify-between gap-2">
                  <span>印厂实测（选填）</span>
                  <input key={cover.printerSpineMm ?? 'empty'} type="number" min={0} max={500} step={0.01}
                    defaultValue={cover.printerSpineMm ?? ''} placeholder="mm"
                    onBlur={(e) => {
                      const value = Number(e.target.value);
                      if (e.target.value === '') onUpdateCover({ printerSpineMm: undefined });
                      else if (Number.isFinite(value) && value >= 0 && value <= 500)
                        onUpdateCover({ printerSpineMm: value });
                      else e.target.value = String(cover.printerSpineMm ?? '');
                    }} className="w-16 rounded border border-stone-200 px-1.5 py-1" />
                </label>
                {fullUrl && Math.abs(spineMm - (cover.printerSpineMm ?? spec.estimatedSpineMm)) > 0.5 && (
                  <p className="text-amber-700">画稿书脊为 {spineMm} mm，{cover.printerSpineMm !== undefined ? '印厂实测' : '书籍预估'}为 {cover.printerSpineMm ?? spec.estimatedSpineMm} mm。已按画稿尺寸预览，请在送印前核对。</p>
                )}
                {fullUrl && whiteEdgeHint && (
                  <p className="text-amber-700">图片四周可能有白边。反推结果可能包含白边，请核对画稿折痕位置。</p>
                )}
                {fullUrl && spreadImage && inferredSpine === undefined && (
                  <p className="text-amber-700">无法从图片比例推算书脊，请核对开本、出血和额外白边。</p>
                )}
                {fullUrl && inferredSpine !== undefined && Math.abs(inferredSpine - spineMm) > 0.5 && (
                  <p className="text-amber-700">图片比例与当前画稿尺寸不一致，请核对折痕线及白边。</p>
                )}
                <p className="text-[10px] text-stone-500">反推假设封底与封面等宽、四边出血一致，且没有勒口或裁切标记。画稿尺寸在导入后保持不变。</p>
              </div>
            )}

            {cover.mode === 'full-spread' && spreadImage && (
              <div className="rounded-lg border border-stone-200 bg-white p-2.5 space-y-2">
                <div className="font-medium text-stone-800">导出原图裁切</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([['back', '封底 PNG'], ['spine', '书脊 PNG'], ['front', '封面 PNG']] as const).map(([panel, label]) => (
                    <button key={panel} type="button" disabled={exporting || (panel === 'spine' && spineMm === 0)}
                      onClick={() => void handleExportParts(panel)}
                      className="rounded border border-stone-200 px-2 py-1.5 disabled:opacity-40">{label}</button>
                  ))}
                  <button type="button" disabled={exporting} onClick={() => void handleExportParts()}
                    className="rounded border border-stone-200 px-2 py-1.5 disabled:opacity-40">打包 ZIP</button>
                </div>
                <p className="text-[10px] text-stone-500">保留原图像素，去除外侧出血，不含软件叠加的文字。</p>
              </div>
            )}

            {/* 书脊文字自定义 */}
            <div className="rounded-lg border border-stone-200 bg-white p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-stone-800">书脊文字</span>
                <label className="flex items-center gap-1 cursor-pointer text-[11px] text-stone-600">
                  <input
                    type="checkbox"
                    checked={cover.showSpineText !== false}
                    onChange={(e) => onUpdateCover({ showSpineText: e.target.checked })}
                    className="accent-stone-900"
                  />
                  显示
                </label>
              </div>
              {cover.showSpineText !== false && (
                <>
                  <input
                    type="text"
                    value={spineTextValue}
                    placeholder="书名 · 作者"
                    onChange={(e) => onUpdateCover({ spineText: e.target.value })}
                    className="w-full px-2 py-1 rounded border border-stone-200 bg-stone-50 text-[11px]"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-stone-500 flex-1">
                      <span>字号</span>
                      <input
                        type="range"
                        min={6}
                        max={16}
                        step={1}
                        value={spineTextSize}
                        onChange={(e) => onUpdateCover({ spineTextSize: Number(e.target.value) })}
                        className="flex-1 studio-range"
                      />
                      <span className="font-mono w-5 text-right">{spineTextSize}</span>
                    </label>
                    <label className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-stone-200 bg-stone-50 cursor-pointer shrink-0">
                      <input
                        type="color"
                        value={spineTextColor}
                        onChange={(e) => onUpdateCover({ spineTextColor: e.target.value })}
                        className="w-4 h-4 border-0 bg-transparent cursor-pointer"
                      />
                      <span className="text-[10px] text-stone-500">字色</span>
                    </label>
                  </div>
                </>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-stone-200">
              <div>
                <div className="flex justify-between text-[11px] text-stone-500 mb-0.5">
                  <span>图片缩放</span>
                  <span className="font-mono">{Math.round(cover.zoom * 100)}%</span>
                </div>
                <input type="range" min={0.6} max={2} step={0.05} value={cover.zoom} onChange={(e) => onUpdateCover({ zoom: Number(e.target.value) })} className="w-full studio-range" />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-stone-500 mb-0.5">
                  <span>水平微调</span>
                  <span className="font-mono">{cover.offsetX}%</span>
                </div>
                <input type="range" min={-30} max={30} step={1} value={cover.offsetX} onChange={(e) => onUpdateCover({ offsetX: Number(e.target.value) })} className="w-full studio-range" />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-stone-500 mb-0.5">
                  <span>垂直微调</span>
                  <span className="font-mono">{cover.offsetY}%</span>
                </div>
                <input type="range" min={-30} max={30} step={1} value={cover.offsetY} onChange={(e) => onUpdateCover({ offsetY: Number(e.target.value) })} className="w-full studio-range" />
              </div>
              <button
                type="button"
                onClick={() => onUpdateCover({ zoom: 1, offsetX: 0, offsetY: 0 })}
                className="w-full py-1 rounded border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> 重置位置与缩放
              </button>
            </div>

            <div className="rounded-lg bg-white border border-stone-200 p-2.5 space-y-1 text-[11px]">
              <div className="font-medium text-stone-800">给画师 / 印厂的展开尺寸参考</div>
              <div className="font-mono text-stone-600">展开成品：{spreadTrimW} × {trimH} mm</div>
              <div className="font-mono text-stone-900 font-medium">含 {bleed}mm 出血：{spreadBleedW} × {spreadBleedH} mm</div>
              <div className="text-[10px] text-stone-500">
                书脊宽度按 {spec.totalPages}P 预估约 {spec.estimatedSpineMm}mm；实际送印请向印厂确认纸张实测厚度。
              </div>
            </div>
          </aside>

          {/* 右侧主预览区：三视图 + 立体成书 / 印厂展开裁切线 */}
          <div className="flex-1 p-5 bg-[#f4f3ef] flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setTab('triview')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${
                  tab === 'triview' ? 'bg-stone-900 text-white' : 'bg-white border border-stone-200 text-stone-600'
                }`}
              >
                正 / 侧 / 反三视图 &amp; 立体成书
              </button>
              <button
                type="button"
                onClick={() => setTab('crop')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${
                  tab === 'crop' ? 'bg-stone-900 text-white' : 'bg-white border border-stone-200 text-stone-600'
                }`}
              >
                印厂展开裁切预览（红=出血 · 蓝=书脊）
              </button>
            </div>

            {tab === 'triview' ? (
              <div className="space-y-6 my-auto">
                {/* 三视图：按真实展开顺序 背面（封底/尾巴）→ 书脊 → 正面（封面） */}
                <div className="flex flex-wrap items-end justify-center gap-6">
                  {/* 背面（尾巴/封底） */}
                  <div className="flex flex-col items-center gap-2">
                    <div
                      className="relative overflow-hidden shadow-lg border border-black/10 rounded-[2px]"
                      style={{ width: 175, aspectRatio: `${trimW} / ${trimH}`, background: cover.bgColor }}
                    >
                      {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={geometry.panels.back} label="封底预览" />
                      ) : backUrl ? (
                        <img src={backUrl} alt="背面封底" className="w-full h-full object-cover" style={{ transform: imgTransform }} />
                      ) : (
                        <div className="h-full p-4 flex flex-col justify-between text-stone-500 font-serif-sc">
                          <div className="text-[10px] tracking-widest opacity-60">BACK COVER</div>
                          <div className="text-[10px] opacity-60">{spec.bindingLabel} · {spec.totalPages}P</div>
                        </div>
                      )}
                    </div>
                    <span className="text-[11px] text-stone-600 font-mono">背面（封底）· {trimW}×{trimH}mm</span>
                  </div>

                  {/* 侧面（书脊） */}
                  <div className="flex flex-col items-center gap-2">
                    <div
                      className="relative overflow-hidden shadow-lg rounded-[1px] flex items-center justify-center"
                      style={{
                        width: (spineMm / trimW) * 175,
                        height: Math.round((trimH / trimW) * 175),
                        background: cover.spineColor,
                      }}
                    >
                      {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={geometry.panels.spine} label="书脊预览" />
                      ) : spineUrl ? (
                        <img src={spineUrl} alt="书脊背景" className="w-full h-full object-cover" />
                      ) : null}
                      {showSpineText && spineMm > 0 && !(cover.mode === 'full-spread' && fullUrl) && (
                        <span
                          className="relative z-10 font-serif-sc tracking-widest truncate px-0.5 select-none"
                          style={{
                            writingMode: 'vertical-rl',
                            color: spineTextColor,
                            fontSize: `${spineTextSize}px`,
                          }}
                        >
                          {spineTextValue}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-stone-600 font-mono">
                      书脊 · {spineMm > 0 ? `画稿 ${spineMm}mm` : '无脊'}
                    </span>
                  </div>

                  {/* 正面（封面） */}
                  <div className="flex flex-col items-center gap-2">
                    <div
                      className="relative overflow-hidden shadow-lg border border-black/10 rounded-[2px]"
                      style={{ width: 175, aspectRatio: `${trimW} / ${trimH}`, background: cover.bgColor }}
                    >
                      {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={geometry.panels.front} label="封面预览" />
                      ) : frontUrl ? (
                        <img src={frontUrl} alt="正面封面" className="w-full h-full object-cover" style={{ transform: imgTransform }} />
                      ) : (
                        <div className="h-full p-4 flex flex-col justify-between text-stone-700 font-serif-sc">
                          <div className="text-[10px] tracking-widest opacity-60">FRONT COVER</div>
                          <div>
                            <div className="text-sm font-semibold leading-snug">{book.meta.title}</div>
                            <div className="text-[10px] opacity-70 mt-1">{book.meta.author}</div>
                          </div>
                        </div>
                      )}
                    </div>
                    <span className="text-[11px] text-stone-600 font-mono">正面（封面）· {trimW}×{trimH}mm</span>
                  </div>
                </div>

                {/* 立体成书质感参考：封底（尾巴）→ 书脊 → 封面（正面）微张立体视图 */}
                <div className="pt-4 border-t border-stone-200/80 flex flex-col items-center gap-2">
                  <div className="text-[11px] text-stone-500">立体成书质感参考（封底 · 书脊 · 封面）</div>
                  <div style={{ perspective: '950px' }} className="py-2">
                    <div className="relative flex items-stretch justify-center" style={{ transformStyle: 'preserve-3d' }}>
                      {/* 左：封底（尾巴，微向后折） */}
                      <div
                        className="relative overflow-hidden shadow-xl border border-black/15 rounded-l-[2px]"
                        style={{
                          width: 145,
                          height: Math.round((trimH / trimW) * 145),
                          background: cover.bgColor,
                          transform: 'rotateY(24deg)',
                          transformOrigin: 'right center',
                          filter: 'brightness(0.94)',
                        }}
                      >
                        {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={geometry.panels.back} label="封底预览" />
                        ) : backUrl ? (
                          <img src={backUrl} alt="" className="w-full h-full object-cover" style={{ transform: imgTransform }} />
                        ) : (
                          <div className="h-full p-3 flex flex-col justify-end font-serif-sc text-stone-500">
                            <div className="text-[10px]">{spec.bindingLabel} · {spec.totalPages}P</div>
                          </div>
                        )}
                        <div className="absolute inset-y-0 right-0 w-3 bg-gradient-to-l from-black/15 to-transparent pointer-events-none" />
                      </div>
                      {/* 中：书脊 */}
                      <div
                        className="relative overflow-hidden border-y border-black/20 shadow-md flex items-center justify-center"
                        style={{
                          width: (spineMm / trimW) * 145,
                          height: Math.round((trimH / trimW) * 145),
                          background: cover.spineColor,
                        }}
                      >
                        {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={geometry.panels.spine} label="书脊预览" />
                        ) : spineUrl ? (
                          <img src={spineUrl} alt="" className="w-full h-full object-cover" />
                        ) : null}
                        {showSpineText && spineMm > 0 && !(cover.mode === 'full-spread' && fullUrl) && (
                          <span
                            className="relative z-10 font-serif-sc truncate select-none"
                            style={{
                              writingMode: 'vertical-rl',
                              color: spineTextColor,
                              fontSize: `${Math.max(7, Math.round(spineTextSize * 0.85))}px`,
                            }}
                          >
                            {spineTextValue}
                          </span>
                        )}
                      </div>
                      {/* 右：正面封面（微向后折，突出立体感） */}
                      <div
                        className="relative overflow-hidden shadow-2xl border border-black/15 rounded-r-[2px]"
                        style={{
                          width: 145,
                          height: Math.round((trimH / trimW) * 145),
                          background: cover.bgColor,
                          transform: 'rotateY(-22deg)',
                          transformOrigin: 'left center',
                        }}
                      >
                        {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={geometry.panels.front} label="封面预览" />
                        ) : frontUrl ? (
                          <img src={frontUrl} alt="" className="w-full h-full object-cover" style={{ transform: imgTransform }} />
                        ) : (
                          <div className="h-full p-3.5 flex flex-col justify-end font-serif-sc">
                            <div className="text-xs font-semibold text-stone-800">{book.meta.title}</div>
                            <div className="text-[10px] text-stone-500 mt-0.5">{book.meta.author}</div>
                          </div>
                        )}
                        <div className="absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/15 to-transparent pointer-events-none" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* 印厂展开裁切预览（红=出血，黑=成品，蓝=书脊折痕） */
              <div className="my-auto flex flex-col items-center gap-3">
                <div
                  className="relative w-full max-w-[660px] overflow-hidden shadow-xl border border-stone-300"
                  style={{ aspectRatio: `${spreadBleedW} / ${spreadBleedH}`, background: cover.bgColor }}
                >
                  {cover.mode === 'full-spread' && fullUrl ? (
                          <CoverRegion image={spreadImage} drawing={drawing} region={wholeSpread} label="全展开封面" />
                  ) : (
                    <div className="absolute inset-0 flex">
                      <div className="relative overflow-hidden" style={{ width: `${backEndPct}%` }}>
                        {backUrl && <img src={backUrl} alt="封底" className="w-full h-full object-cover" style={{ transform: imgTransform }} />}
                      </div>
                      <div className="relative overflow-hidden flex items-center justify-center" style={{ width: `${spineEndPct - backEndPct}%`, background: cover.spineColor }}>
                        {spineUrl && <img src={spineUrl} alt="书脊" className="absolute inset-0 w-full h-full object-cover" />}
                        {showSpineText && spineMm > 0 && !(cover.mode === 'full-spread' && fullUrl) && (
                          <span
                            className="relative z-10 font-serif-sc tracking-widest truncate select-none"
                            style={{
                              writingMode: 'vertical-rl',
                              color: spineTextColor,
                              fontSize: `${spineTextSize}px`,
                            }}
                          >
                            {spineTextValue}
                          </span>
                        )}
                      </div>
                      <div className="relative overflow-hidden flex-1">
                        {frontUrl && <img src={frontUrl} alt="封面" className="w-full h-full object-cover" style={{ transform: imgTransform }} />}
                      </div>
                    </div>
                  )}

                  {/* 红色 3mm 出血裁切框 */}
                  <div
                    className="absolute border border-dashed border-red-500/90 pointer-events-none"
                    style={{
                      left: `${bleedPctX}%`,
                      right: `${bleedPctX}%`,
                      top: `${bleedPctY}%`,
                      bottom: `${bleedPctY}%`,
                    }}
                  />
                  {/* 蓝色书脊左右折痕线 */}
                  <div
                    className="absolute inset-y-0 border-l border-dashed border-sky-500 pointer-events-none"
                    style={{ left: `${backEndPct}%` }}
                  />
                  <div
                    className="absolute inset-y-0 border-l border-dashed border-sky-500 pointer-events-none"
                    style={{ left: `${spineEndPct}%` }}
                  />

                  <span className="absolute top-2 left-3 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono pointer-events-none">
                    封底 ({trimW}mm)
                  </span>
                  <span
                    className="absolute top-2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-sky-700/90 text-white text-[10px] font-mono pointer-events-none whitespace-nowrap"
                    style={{ left: `${(backEndPct + spineEndPct) / 2}%` }}
                  >
                    书脊 {spineMm}mm
                  </span>
                  <span className="absolute top-2 right-3 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono pointer-events-none">
                    封面 ({trimW}mm)
                  </span>
                </div>
                <div className="text-[11px] text-stone-600 font-mono">
                  红色虚线外侧为 {bleed}mm 裁切出血区 · 蓝色虚线间为画稿书脊区（重要文字/人脸请远离红线与蓝线至少 5mm）
                </div>
              </div>
            )}
          </div>
        </div>
    </ModalShell>
  );
}
