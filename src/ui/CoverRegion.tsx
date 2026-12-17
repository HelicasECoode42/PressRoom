import { useEffect, useRef } from 'react';
import type { Rect } from '../core/cover/coverGeometry';
import { drawSpreadRegion, type CoverDrawing } from '../infra/coverRenderer';

interface Props {
  image?: HTMLImageElement;
  drawing: Omit<CoverDrawing, 'image'>;
  region: Rect;
  label: string;
  pixelSize?: { width: number; height: number };
}

/** A panel and the full spread use the same physical coordinates as PNG export. */
export function CoverRegion({ image, drawing, region, label, pixelSize }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const ctx = target.getContext('2d');
    if (ctx && region.width > 0 && region.height > 0) {
      ctx.clearRect(0, 0, target.width, target.height);
      drawSpreadRegion(ctx, { ...drawing, image }, region, target.width, target.height);
    }
  }, [ image, drawing, region ]);
  const scale = Math.min(4, 2048 / Math.max(region.width, region.height, 1));
  return <canvas ref={canvas} role="img" aria-label={label}
    width={pixelSize?.width ?? Math.max(1, Math.round(region.width * scale))}
    height={pixelSize?.height ?? Math.max(1, Math.round(region.height * scale))}
    className="absolute inset-0 w-full h-full" />;
}
