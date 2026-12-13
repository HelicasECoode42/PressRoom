import type { FontDescriptor } from '../../core/schema/types';
import { BUILTIN_FONTS } from '../../core/style/presets';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getFontCssClass(fontId: string, allFonts: FontDescriptor[]): string {
  return allFonts.find((f) => f.id === fontId)?.cssClass ?? BUILTIN_FONTS[0].cssClass;
}
