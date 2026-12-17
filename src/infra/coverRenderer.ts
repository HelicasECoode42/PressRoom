import { spreadPlacement, type CoverGeometry, type CoverPanel, type Rect } from '../core/cover/coverGeometry';

export function loadCoverImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

export interface CoverDrawing {
  geometry: CoverGeometry;
  image?: HTMLImageElement;
  zoom: number;
  offsetX: number;
  offsetY: number;
  background: string;
  spineBackground: string;
  spineText?: string;
  spineTextColor: string;
  spineTextSize: number;
}

/** Draw in physical coordinates so previews and exports share the same sampling. */
export function drawSpreadRegion(
  ctx: CanvasRenderingContext2D, drawing: CoverDrawing, region: Rect, width: number, height: number,
): void {
  if (region.width <= 0 || region.height <= 0 || width <= 0 || height <= 0) return;
  ctx.save();
  ctx.scale(width / region.width, height / region.height);
  ctx.translate(-region.x, -region.y);
  ctx.beginPath();
  ctx.rect(region.x, region.y, region.width, region.height);
  ctx.clip();
  const { geometry, image } = drawing;
  ctx.fillStyle = drawing.background;
  ctx.fillRect(0, 0, geometry.width, geometry.height);
  if (!image) {
    const s = geometry.panels.spine;
    ctx.fillStyle = drawing.spineBackground;
    ctx.fillRect(s.x, s.y, s.width, s.height);
  } else {
    const p = spreadPlacement(geometry, image.naturalWidth, image.naturalHeight,
      drawing.zoom, drawing.offsetX, drawing.offsetY);
    ctx.drawImage(image, p.x, p.y, p.width, p.height);
  }
  const s = geometry.panels.spine;
  if (drawing.spineText && s.width > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(s.x, s.y, s.width, s.height);
    ctx.clip();
    const fontMm = Math.min(drawing.spineTextSize * 25.4 / 96, s.width * 0.9);
    const chars = Array.from(drawing.spineText);
    const step = fontMm * 1.2;
    ctx.font = `500 ${fontMm}px "Source Han Serif SC", "Songti SC", serif`;
    ctx.fillStyle = drawing.spineTextColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const start = s.y + (s.height - (chars.length - 1) * step) / 2;
    chars.forEach((ch, i) => ctx.fillText(ch, s.x + s.width / 2, start + i * step));
    ctx.restore();
  }
  ctx.restore();
}

export function drawCoverPanel(ctx: CanvasRenderingContext2D, drawing: CoverDrawing, panel: CoverPanel,
  width: number, height: number): void {
  drawSpreadRegion(ctx, drawing, drawing.geometry.panels[panel], width, height);
}

/** A conservative hint only. White artwork can also trigger this check. */
export function hasWhiteEdgeHint(data: Uint8ClampedArray, size: number): boolean {
  if (size < 4 || data.length !== size * size * 4) return false;
  const white = (x: number, y: number) => {
    const i = (y * size + x) * 4;
    return data[i + 3] > 240 && data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245;
  };
  const edges = [0, 0, 0, 0];
  let inner = 0;
  let count = 0;
  for (let i = 0; i < size; i++) {
    if (white(i, 0)) edges[0]++;
    if (white(i, size - 1)) edges[1]++;
    if (white(0, i)) edges[2]++;
    if (white(size - 1, i)) edges[3]++;
  }
  for (let y = 2; y < size - 2; y++) for (let x = 2; x < size - 2; x++) {
    count++;
    if (white(x, y)) inner++;
  }
  return edges.every((n) => n / size > 0.98) && inner / count < 0.9;
}

export function inspectWhiteEdges(image: HTMLImageElement): boolean {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  try {
    ctx.drawImage(image, 0, 0, 128, 128);
    return hasWhiteEdgeHint(ctx.getImageData(0, 0, 128, 128).data, 128);
  } catch {
    return false;
  }
}
