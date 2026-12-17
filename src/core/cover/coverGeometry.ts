export type CoverPanel = 'back' | 'spine' | 'front';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CoverGeometry {
  width: number;
  height: number;
  panels: Record<CoverPanel, Rect>;
}

/** Coordinates are in millimetres, measured from the top left of the bleed area. */
export function coverGeometry(width: number, height: number, spine: number, bleed: number): CoverGeometry {
  if (![width, height, spine, bleed].every(Number.isFinite) ||
      width <= 0 || height <= 0 || spine < 0 || bleed < 0) {
    throw new RangeError('封面尺寸无效');
  }
  return {
    width: 2 * width + spine + 2 * bleed,
    height: height + 2 * bleed,
    panels: {
      back: { x: bleed, y: bleed, width, height },
      spine: { x: bleed + width, y: bleed, width: spine, height },
      front: { x: bleed + width + spine, y: bleed, width, height },
    },
  };
}

/** Fit the complete image to the spread once. All panels use the same placement. */
export function spreadPlacement(
  geometry: CoverGeometry, imageWidth: number, imageHeight: number,
  zoom = 1, offsetX = 0, offsetY = 0,
): Rect {
  if (imageWidth <= 0 || imageHeight <= 0 || zoom <= 0) throw new RangeError('图片尺寸无效');
  const scale = Math.max(geometry.width / imageWidth, geometry.height / imageHeight) * zoom;
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return {
    x: (geometry.width - width) / 2 + geometry.width * offsetX / 100,
    y: (geometry.height - height) / 2 + geometry.height * offsetY / 100,
    width, height,
  };
}

/** Convert a physical region into the corresponding (possibly fractional) source pixels. */
export function sourceRect(panel: Rect, placement: Rect, imageWidth: number, imageHeight: number): Rect {
  return {
    x: (panel.x - placement.x) / placement.width * imageWidth,
    y: (panel.y - placement.y) / placement.height * imageHeight,
    width: panel.width / placement.width * imageWidth,
    height: panel.height / placement.height * imageHeight,
  };
}

/** Assumes an equal-width front and back, symmetric bleed and no marks or flaps. */
export function inferSpineMm(width: number, height: number, bleed: number,
  imageWidth: number, imageHeight: number): number | undefined {
  if (![width, height, bleed, imageWidth, imageHeight].every(Number.isFinite) ||
      width <= 0 || height <= 0 || bleed < 0 || imageWidth <= 0 || imageHeight <= 0) return undefined;
  const spine = imageWidth / imageHeight * (height + 2 * bleed) - 2 * width - 2 * bleed;
  // Floating point arithmetic can produce a tiny negative value for a zero spine.
  if (spine < -1e-8 || spine > 500) return undefined;
  return Math.max(0, Math.round(spine * 100) / 100);
}
