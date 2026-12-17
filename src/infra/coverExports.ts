import JSZip from 'jszip';
import { sourceRect, spreadPlacement, type CoverGeometry, type CoverPanel, type Rect } from '../core/cover/coverGeometry';
import { sanitizeFilename } from '../core/schema/sanitize';
import { triggerBlobDownload } from './exporters';

export interface PixelCrop { x: number; y: number; width: number; height: number }

/** Round shared boundaries once so adjacent panels do not overlap or leave gaps. */
export function pixelCrop(region: Rect, placement: Rect, imageWidth: number, imageHeight: number): PixelCrop {
  const r = sourceRect(region, placement, imageWidth, imageHeight);
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  const right = Math.round(r.x + r.width);
  const bottom = Math.round(r.y + r.height);
  if (x < 0 || y < 0 || right > imageWidth || bottom > imageHeight || right <= x || bottom <= y) {
    throw new RangeError('裁切区域超出原图或不足一个像素，请重置缩放和偏移');
  }
  return { x, y, width: right - x, height: bottom - y };
}

export function coverPixelCrops(geometry: CoverGeometry, imageWidth: number, imageHeight: number,
  zoom: number, offsetX: number, offsetY: number, onlyPanel?: CoverPanel): Partial<Record<CoverPanel, PixelCrop>> {
  const placement = spreadPlacement(geometry, imageWidth, imageHeight, zoom, offsetX, offsetY);
  const crops: Partial<Record<CoverPanel, PixelCrop>> = {};
  for (const panel of ['back', 'spine', 'front'] as const) {
    if ((!onlyPanel || panel === onlyPanel) && geometry.panels[panel].width > 0) crops[panel] = pixelCrop(geometry.panels[panel], placement, imageWidth, imageHeight);
  }
  return crops;
}

const names: Record<CoverPanel, string> = { back: 'back', spine: 'spine', front: 'front' };

/** Copy original pixels without rescaling or adding preview overlays. */
export async function cropPng(image: HTMLImageElement, crop: PixelCrop): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = crop.width;
  canvas.height = crop.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');
  ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG 编码失败')), 'image/png'));
}

export async function exportCoverCrops(title: string, image: HTMLImageElement,
  crops: Partial<Record<CoverPanel, PixelCrop>>, panel?: CoverPanel): Promise<void> {
  const filename = sanitizeFilename(title, 'book');
  if (panel) {
    const crop = crops[panel];
    if (!crop) throw new Error('当前没有此裁切区域');
    triggerBlobDownload(await cropPng(image, crop), `${filename}-${names[panel]}.png`);
    return;
  }
  const zip = new JSZip();
  for (const key of ['back', 'spine', 'front'] as const) {
    const crop = crops[key];
    if (crop) zip.file(`${filename}-${names[key]}.png`, await cropPng(image, crop));
  }
  triggerBlobDownload(await zip.generateAsync({ type: 'blob' }), `${filename}-cover-parts.zip`);
}

/** Render the same panels into a perspective presentation image. */
export async function exportBookMockup(title: string, drawing: import('./coverRenderer').CoverDrawing): Promise<void> {
  const { drawCoverPanel } = await import('./coverRenderer');
  const scale = 4;
  const panelWidth = Math.round(drawing.geometry.panels.front.width * scale);
  const spineWidth = Math.round(drawing.geometry.panels.spine.width * scale);
  const height = Math.round(drawing.geometry.panels.front.height * scale);
  const pad = 64;
  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + panelWidth * 2 + spineWidth;
  canvas.height = pad * 2 + height + 40;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');
  ctx.fillStyle = '#f4f3ef';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#292524';
  ctx.font = '22px serif';
  ctx.fillText(`《${title}》立体样机`, pad, 34);

  const panelCanvas = (panel: CoverPanel, w: number) => {
    const layer = document.createElement('canvas');
    layer.width = w;
    layer.height = height;
    const layerCtx = layer.getContext('2d');
    if (!layerCtx) throw new Error('无法创建画布');
    drawCoverPanel(layerCtx, drawing, panel, w, height);
    return layer;
  };
  // Map vertical strips to a shallow perspective projection.
  const project = (layer: HTMLCanvasElement, x: number, projectedWidth: number, tilt: number) => {
    const strips = Math.min(160, layer.width);
    for (let i = 0; i < strips; i++) {
      const left = Math.round(i * layer.width / strips);
      const right = Math.round((i + 1) * layer.width / strips);
      const t = (i + 0.5) / strips;
      const inset = tilt * t;
      ctx.drawImage(layer, left, 0, right - left, height,
        x + i * projectedWidth / strips, pad + 40 + inset,
        projectedWidth / strips + 0.5, height - inset * 2);
    }
  };
  const backWidth = panelWidth * 0.9;
  const frontWidth = panelWidth * 0.9;
  const xSpine = pad + backWidth;
  project(panelCanvas('back', panelWidth), pad, backWidth, -14);
  if (spineWidth > 0) project(panelCanvas('spine', spineWidth), xSpine, spineWidth, 0);
  project(panelCanvas('front', panelWidth), xSpine + spineWidth, frontWidth, 14);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (value) => value ? resolve(value) : reject(new Error('PNG 编码失败')), 'image/png'));
  triggerBlobDownload(blob, `${sanitizeFilename(title, 'book')}-mockup.png`);
}

/** Render from the original assets at their source pixel density, including new spine pixels. */
export async function exportAdaptedCover(
  title: string,
  drawing: import('./coverRenderer').CoverDrawing,
  sourcePixelHeight: number,
  sourceHeightMm: number,
  kind: 'spread' | 'zip' | CoverPanel,
): Promise<void> {
  const { drawSpreadRegion } = await import('./coverRenderer');
  if (!(sourcePixelHeight > 0 && sourceHeightMm > 0)) throw new Error('原图尚未加载');
  const scale = sourcePixelHeight / sourceHeightMm;
  const filename = sanitizeFilename(title, 'book');
  const render = async (region: Rect): Promise<Blob> => {
    const width = Math.max(1, Math.round(region.width * scale));
    const height = Math.max(1, Math.round(region.height * scale));
    if (width * height > 40_000_000 || width > 32767 || height > 32767)
      throw new Error('导出尺寸超过画布限制，请降低原图尺寸后重试');
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建画布');
    drawSpreadRegion(ctx, drawing, region, width, height);
    return new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('PNG 编码失败')), 'image/png'));
  };
  if (kind === 'spread') {
    triggerBlobDownload(await render({ x: 0, y: 0, width: drawing.geometry.width, height: drawing.geometry.height }),
      `${filename}-adapted-spread.png`);
  } else if (kind === 'zip') {
    const zip = new JSZip();
    for (const panel of ['back', 'spine', 'front'] as const) {
      const region = drawing.geometry.panels[panel];
      if (region.width > 0) zip.file(`${filename}-${names[panel]}.png`, await render(region));
    }
    triggerBlobDownload(await zip.generateAsync({ type: 'blob' }), `${filename}-adapted-parts.zip`);
  } else {
    const region = drawing.geometry.panels[kind];
    if (region.width <= 0) throw new Error('当前没有此裁切区域');
    triggerBlobDownload(await render(region), `${filename}-adapted-${names[kind]}.png`);
  }
}
