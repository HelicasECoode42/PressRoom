import { describe, expect, it } from 'vitest';
import { coverGeometry, sourceRect, spreadPlacement } from '../cover/coverGeometry';

describe('cover geometry', () => {
  it.each([0, 0.8, 1.5, 3.25, 4, 10, 30])('preserves a %s mm spine', (spine) => {
    const g = coverGeometry(148, 210, spine, 3);
    expect(g.width).toBeCloseTo(302 + spine);
    expect(g.height).toBe(216);
    expect(g.panels.spine).toEqual({ x: 151, y: 3, width: spine, height: 210 });
    expect(g.panels.front.x).toBeCloseTo(151 + spine);
    const p = spreadPlacement(g, g.width * 20, g.height * 20);
    const r = sourceRect(g.panels.spine, p, g.width * 20, g.height * 20);
    expect(r.x).toBeCloseTo(3020);
    expect(r.y).toBeCloseTo(60);
    expect(r.width).toBeCloseTo(spine * 20);
    expect(r.height).toBeCloseTo(4200);
  });

  it('supports zero bleed and applies one placement to all panels', () => {
    const g = coverGeometry(148, 210, 3.25, 0);
    const p = spreadPlacement(g, 5985, 4200, 1.2, 5, -3);
    const back = sourceRect(g.panels.back, p, 5985, 4200);
    const spine = sourceRect(g.panels.spine, p, 5985, 4200);
    expect(back.x + back.width).toBeCloseTo(spine.x);
    expect(back.y).toBeCloseTo(spine.y);
  });

  it('rejects invalid dimensions', () => {
    expect(() => coverGeometry(148, 210, -1, 3)).toThrow();
    expect(() => coverGeometry(0, 210, 1, 3)).toThrow();
    expect(() => coverGeometry(148, NaN, 1, 3)).toThrow();
  });
});
