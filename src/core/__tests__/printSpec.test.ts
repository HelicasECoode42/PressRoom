import { describe, expect, it } from 'vitest';
import { createStandardStyle } from '../style/presets';
import { evaluatePrintSpec } from '../print/printSpec';

describe('evaluatePrintSpec', () => {
  it('flags saddle-stitch when pages are not a multiple of 4 or exceed 64P', () => {
    const style = createStandardStyle();
    style.paper.binding = 'saddle-stitch';

    const oddSpec = evaluatePrintSpec(style, 18);
    expect(oddSpec.padPagesNeeded).toBe(2);
    expect(oddSpec.estimatedSpineMm).toBe(0);
    expect(oddSpec.issues.some((i) => i.code === 'PRINT-SADDLE-MULT4' && i.severity === 'error')).toBe(true);

    const thickSpec = evaluatePrintSpec(style, 68);
    expect(thickSpec.padPagesNeeded).toBe(0);
    expect(thickSpec.issues.some((i) => i.code === 'PRINT-SADDLE-MAX64' && i.severity === 'error')).toBe(true);

    const okSpec = evaluatePrintSpec(style, 32);
    expect(okSpec.issues).toEqual([]);
  });

  it('checks even pages and thin spine warning for perfect binding', () => {
    const style = createStandardStyle();
    style.paper.binding = 'perfect';

    const spec = evaluatePrintSpec(style, 15);
    expect(spec.padPagesNeeded).toBe(1);
    expect(spec.issues.map((i) => i.code)).toContain('PRINT-PERFECT-EVEN');
    expect(spec.issues.map((i) => i.code)).toContain('PRINT-PERFECT-THIN');

    const bookSpec = evaluatePrintSpec(style, 132);
    expect(bookSpec.issues).toEqual([]);
    expect(bookSpec.estimatedSpineMm).toBe(7.5);
  });

  it('supports exposed-spine binding with 8P signature advisory and spine estimate', () => {
    const style = createStandardStyle();
    style.paper.binding = 'exposed-spine';
    style.paper.paperType = 'bulky-novel';
    style.paper.paperWeightGsm = 80;

    const spec = evaluatePrintSpec(style, 100);
    expect(spec.bindingLabel).toBe('裸脊锁线');
    expect(spec.padPagesNeeded).toBe(4);
    expect(spec.issues.map((i) => i.code)).toEqual(['PRINT-SEWN-SIGNATURE']);
    expect(spec.estimatedSpineMm).toBeGreaterThan(6);
  });

  it('flags fold mode when panels exceed 1 physical sheet (2 * N panels)', () => {
    const style = createStandardStyle();
    style.paper.size = 'fold';
    style.paper.foldPanels = 3;

    expect(evaluatePrintSpec(style, 6).issues).toEqual([]);
    const overflow = evaluatePrintSpec(style, 7);
    expect(overflow.issues.some((i) => i.code === 'PRINT-FOLD-OVERFLOW' && i.severity === 'error')).toBe(true);
  });
});
