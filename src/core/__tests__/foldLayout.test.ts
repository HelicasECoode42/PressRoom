import { describe, expect, it } from 'vitest';
import { createStandardStyle } from '../style/presets';
import { computeFoldSideLayout } from '../grid/foldLayout';

describe('computeFoldSideLayout', () => {
  it('computes 97 + 100 + 100mm front and mirrored 100 + 100 + 97mm back for A4 tri-roll fold', () => {
    const style = createStandardStyle();
    style.paper.size = 'fold';
    style.paper.foldKind = 'tri-roll';
    style.paper.foldPanels = 3;
    style.paper.foldSheetMm = { width: 297, height: 210 };

    const front = computeFoldSideLayout(style, 0);
    expect(front.isFront).toBe(true);
    expect(front.panels.map((p) => p.widthMm)).toEqual([97, 100, 100]);
    expect(front.panels.map((p) => p.label)).toEqual(['内折面', '封底', '封面']);
    expect(front.creaseOffsetsMm).toEqual([97, 197]);

    const back = computeFoldSideLayout(style, 1);
    expect(back.isFront).toBe(false);
    expect(back.panels.map((p) => p.widthMm)).toEqual([100, 100, 97]);
    expect(back.panels.map((p) => p.label)).toEqual(['内页 P1', '内页 P2', '内页 P3']);
    expect(back.creaseOffsetsMm).toEqual([100, 200]);
  });

  it('computes equal widths for accordion 3-fold and A4 2-fold booklet', () => {
    const style = createStandardStyle();
    style.paper.size = 'fold';
    style.paper.foldKind = 'accordion';
    style.paper.foldPanels = 3;
    style.paper.foldSheetMm = { width: 297, height: 210 };

    const acc = computeFoldSideLayout(style, 0);
    expect(acc.panels.map((p) => p.widthMm)).toEqual([99, 99, 99]);

    style.paper.foldPanels = 2;
    const halfFront = computeFoldSideLayout(style, 0);
    expect(halfFront.panels.map((p) => p.label)).toEqual(['封底', '封面']);
    expect(halfFront.panels.map((p) => p.widthMm)).toEqual([148.5, 148.5]);
  });
});
