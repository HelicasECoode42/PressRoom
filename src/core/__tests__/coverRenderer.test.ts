import { describe, expect, it } from 'vitest';
import { hasWhiteEdgeHint } from '../../infra/coverRenderer';

describe('white edge hint', () => {
  it('flags a white border around colored artwork without claiming the spine is known', () => {
    const size = 8;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
      data[(y * size + x) * 4] = 30;
    }
    expect(hasWhiteEdgeHint(data, size)).toBe(true);
    expect(hasWhiteEdgeHint(new Uint8ClampedArray(data.length).fill(255), size)).toBe(false);
    data[0] = 0;
    expect(hasWhiteEdgeHint(data, size)).toBe(false);
  });
});
