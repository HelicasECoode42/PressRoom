import { describe, expect, it } from 'vitest';
import { coverGeometry, planCoverAdaptation, type AdaptationOptions } from '../cover/coverGeometry';
import { estimateSpineMm } from '../grid/gridCalculator';

const options: AdaptationOptions = {
  method: 'stretch', direction: 'both', sampleWidthMm: 0.5,
  color: '#112233', endColor: '#445566', cropAnchor: 0.5,
};

describe('cover adaptation', () => {
  it.each([[5, 7], [7, 5], [0, 5], [5, 0], [0, 0], [5, 5], [0.8, 3.25]])(
    'preserves outside panels for %s → %s mm', (from, to) => {
      const source = coverGeometry(148, 210, from, 3);
      const plan = planCoverAdaptation(source, to, options);
      expect(plan.target.panels.spine.width).toBe(to);
      expect(plan.segments.reduce((n, s) => n + s.width, 0)).toBeCloseTo(plan.target.width);
      expect(plan.segments[0]).toMatchObject({ kind: 'copy', sourceX: 0, width: 151 });
      expect(plan.segments.at(-1)).toMatchObject({ kind: 'copy', sourceX: 151 + from, width: 151 });
    });
  it('respects extension direction and crop anchor', () => {
    const source = coverGeometry(148, 210, 7, 3);
    const cut = planCoverAdaptation(source, 5, { ...options, cropAnchor: 1 });
    expect(cut.segments[1]).toMatchObject({ sourceX: 153, width: 5 });
    const grow = planCoverAdaptation(source, 9, { ...options, direction: 'right' });
    expect(grow.segments[1]).toMatchObject({ kind: 'copy', width: 7 });
    expect(grow.segments[2]).toMatchObject({ kind: 'stretch', width: 2 });
  });
  it('uses measured paper thickness when supplied', () => {
    expect(estimateSpineMm(200, 'dowling', 80, 0.12)).toBe(12.5);
    expect(estimateSpineMm(200, 'dowling', 80)).toBe(10.5);
  });
});

describe('source review and edge sampling', () => {
  it('requires review for white borders and implausible spines', async () => {
    const { isPlausibleSpine } = await import('../cover/coverGeometry');
    expect(isPlausibleSpine(3.25, 2, false)).toBe(true);
    expect(isPlausibleSpine(3.25, 2, true)).toBe(false);
    expect(isPlausibleSpine(500, 2, false)).toBe(false);
    expect(isPlausibleSpine(undefined, 2, false)).toBe(false);
  });
  it('anchors extension bands at the adjacent source edges', () => {
    const plan = planCoverAdaptation(coverGeometry(148, 210, 5, 3), 7, options);
    expect(plan.segments[1]).toMatchObject({ kind: 'stretch', reverse: true, anchor: 'right' });
    expect(plan.segments[3]).toMatchObject({ kind: 'stretch', reverse: true, anchor: 'left' });
    const zero = planCoverAdaptation(coverGeometry(148, 210, 0, 3), 5, { ...options, method: 'mirror' });
    expect(zero.segments[1]).toMatchObject({ kind: 'mirror', reverse: false, anchor: 'right' });
    expect(zero.segments[2]).toMatchObject({ kind: 'mirror', reverse: false, anchor: 'left' });
  });
});
