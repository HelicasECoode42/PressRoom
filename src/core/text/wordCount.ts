import type { ContentBlock } from '../schema/types';

/** Count each Han character and each group of other letters or digits in body text. */
export function countBodyWords(blocks: readonly ContentBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    if (block.type !== 'paragraph' && block.type !== 'letter') continue;
    if (block.type === 'letter' && (block.title === 'AO3-META' || block.title === 'Summary' || block.title === 'Notes')) continue;
    const text = block.raw.normalize('NFKC').replace(/\[\^\d+\]/g, '');
    const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
    const words = text.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)?.length ?? 0;
    total += han + words;
  }
  return total;
}
