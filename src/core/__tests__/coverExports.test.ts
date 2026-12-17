import { describe, expect, it } from 'vitest';
import { coverGeometry } from '../cover/coverGeometry';
import { coverPixelCrops, pixelCrop } from '../../infra/coverExports';

describe('original pixel crops', () => {
  it.each([0, 0.8, 3.25, 30])('keeps adjacent boundaries for %s mm', (spine) => {
    const g = coverGeometry(148, 210, spine, 3);
    const crops = coverPixelCrops(g, Math.round(g.width * 20), 4320, 1, 0, 0);
    expect(crops.back?.width).toBe(2960);
    expect(crops.front?.width).toBe(2960);
    if (spine === 0) expect(crops.spine).toBeUndefined();
    else {
      expect(crops.spine?.width).toBe(Math.round(spine * 20));
      expect(crops.back!.x + crops.back!.width).toBe(crops.spine!.x);
      expect(crops.spine!.x + crops.spine!.width).toBe(crops.front!.x);
    }
    expect(crops.back?.y).toBe(60);
  });

  it('rejects regions outside the original image', () => {
    expect(() => pixelCrop({ x: -1, y: 0, width: 5, height: 5 },
      { x: 0, y: 0, width: 10, height: 10 }, 100, 100)).toThrow();
  });
});

it('validates only the requested panel on single export', () => {
  const g = coverGeometry(148, 210, 5, 3);
  // Shift right so the back is outside the image while the front remains inside.
  expect(() => coverPixelCrops(g, 6120, 4320, 1, 5, 0)).toThrow();
  expect(coverPixelCrops(g, 6120, 4320, 1, 5, 0, 'front').front).toBeDefined();
});
