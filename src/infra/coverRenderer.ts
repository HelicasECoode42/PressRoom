import { spreadPlacement, type CoverGeometry, type CoverPanel, type Rect, type CoverAdaptation } from '../core/cover/coverGeometry';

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
  panelImages?: Partial<Record<CoverPanel, HTMLImageElement>>;
  adaptation?: CoverAdaptation;
  fillColor?: string;
  endColor?: string;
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
  const { geometry } = drawing;
  const source = drawing.adaptation?.source ?? geometry;
  const paintSource = () => {
    ctx.fillStyle = drawing.background;
    ctx.fillRect(0, 0, source.width, source.height);
    if (drawing.image) {
      const p = spreadPlacement(source, drawing.image.naturalWidth, drawing.image.naturalHeight,
        drawing.zoom, drawing.offsetX, drawing.offsetY);
      ctx.drawImage(drawing.image, p.x, p.y, p.width, p.height);
    } else {
      const spine = source.panels.spine;
      ctx.fillStyle = drawing.spineBackground;
      ctx.fillRect(spine.x, spine.y, spine.width, spine.height);
      for (const panel of ['back', 'spine', 'front'] as const) {
        const img = drawing.panelImages?.[panel];
        const r = source.panels[panel];
        if (!img || r.width <= 0) continue;
        ctx.save();
        // Split images describe trim panels. Extend their outermost pixels into bleed.
        const bleed = r.y;
        const outer = { x: panel === 'back' ? 0 : r.x, y: 0,
          width: r.width + (panel === 'spine' ? 0 : bleed), height: source.height };
        ctx.beginPath(); ctx.rect(outer.x, outer.y, outer.width, outer.height); ctx.clip();
        const scale = Math.max(r.width / img.naturalWidth, r.height / img.naturalHeight) * drawing.zoom;
        const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
        const x = r.x + (r.width - w) / 2 + r.width * drawing.offsetX / 100;
        const y = r.y + (r.height - h) / 2 + r.height * drawing.offsetY / 100;
        ctx.drawImage(img, x, y, w, h);
        // Fill only the bleed area from the nearest rendered edge.
        ctx.beginPath(); ctx.rect(outer.x, outer.y, outer.width, outer.height);
        ctx.rect(r.x, r.y, r.width, r.height); ctx.clip('evenodd');
        const sx = Math.max(0, Math.min(img.naturalWidth - 1, (r.x - x) / scale));
        const sy = Math.max(0, Math.min(img.naturalHeight - 1, (r.y - y) / scale));
        const sw = Math.max(1, Math.min(img.naturalWidth - sx, r.width / scale));
        const sh = Math.max(1, Math.min(img.naturalHeight - sy, r.height / scale));
        ctx.drawImage(img, sx, sy, sw, 1, r.x, 0, r.width, bleed);
        ctx.drawImage(img, sx, sy + sh - 1, sw, 1, r.x, r.y + r.height, r.width, bleed);
        if (panel !== 'spine') {
          const left = panel === 'back';
          const edgeX = left ? sx : sx + sw - 1;
          const destX = left ? 0 : r.x + r.width;
          ctx.drawImage(img, edgeX, sy, 1, sh, destX, 0, bleed, source.height);
        }
        ctx.restore();
      }
    }
  };
  if (!drawing.adaptation) {
    paintSource();
  } else {
    ctx.fillStyle = drawing.background;
    ctx.fillRect(0, 0, geometry.width, geometry.height);
    for (const segment of drawing.adaptation.segments) {
      ctx.save();
      ctx.beginPath(); ctx.rect(segment.x, 0, segment.width, geometry.height); ctx.clip();
      if (segment.kind === 'color' || segment.kind === 'gradient') {
        if (segment.kind === 'gradient') {
          const gradient = ctx.createLinearGradient(segment.x, 0, segment.x + segment.width, 0);
          gradient.addColorStop(0, drawing.fillColor ?? drawing.spineBackground);
          gradient.addColorStop(1, drawing.endColor ?? drawing.spineBackground);
          ctx.fillStyle = gradient;
        } else ctx.fillStyle = drawing.fillColor ?? drawing.spineBackground;
        ctx.fillRect(segment.x, 0, segment.width, geometry.height);
      } else if (segment.kind === 'mirror' && segment.sourceWidth > 0) {
        const band = Math.max(segment.sourceWidth, segment.width / 256);
        for (let i = 0; i * band < segment.width - 1e-9; i++) {
          const rightAnchor = segment.anchor === 'right';
          const x = rightAnchor ? segment.x + segment.width - (i + 1) * band : segment.x + i * band;
          const reverse = rightAnchor ? !segment.reverse : !!segment.reverse;
          const flip = i % 2 ? !reverse : reverse;
          ctx.save();
          ctx.translate(x + (flip ? band : 0), 0);
          ctx.scale((flip ? -1 : 1) * band / segment.sourceWidth, 1);
          ctx.translate(-segment.sourceX, 0);
          ctx.beginPath(); ctx.rect(segment.sourceX, 0, segment.sourceWidth, source.height); ctx.clip();
          paintSource(); ctx.restore();
        }
      } else if (segment.sourceWidth > 0) {
        ctx.translate(segment.x + (segment.reverse ? segment.width : 0), 0);
        ctx.scale((segment.reverse ? -1 : 1) * segment.width / segment.sourceWidth, 1);
        ctx.translate(-segment.sourceX, 0);
        paintSource();
      }
      ctx.restore();
    }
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


/** Sample a small area of the original drawing in millimetres. */
export function sampleCoverColor(drawing: CoverDrawing, x: number, y: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法吸色');
  const width = Math.min(0.5, drawing.geometry.width);
  const height = Math.min(0.5, drawing.geometry.height);
  const region = {
    x: Math.max(0, Math.min(drawing.geometry.width - width, x - width / 2)),
    y: Math.max(0, Math.min(drawing.geometry.height - height, y - height / 2)), width, height,
  };
  drawSpreadRegion(ctx, { ...drawing, adaptation: undefined, spineText: undefined }, region, 8, 8);
  const data = ctx.getImageData(0, 0, 8, 8).data;
  const rgb = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) rgb[c] += data[i + c];
  return '#' + rgb.map(v => Math.round(v / 64).toString(16).padStart(2, '0')).join('');
}
