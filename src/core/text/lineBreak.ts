const leadingPunctuation = /^[，。、；：！？）》】〕〉〗〙〛」』”’］｝﹞﹚·％‰]/u;
const trailingPunctuation = /[（《【〔〈〖〘〚「『“‘［｛﹝﹙]$/u;
const horizontalSpace = /[ \t\u3000]/u;

export function startsWithClosingPunctuation(text: string): boolean {
  return leadingPunctuation.test(text.trimStart());
}

export function allowsColumnBreak(text: string, offset: number, left: string, right: string): boolean {
  let next = offset;
  while (next < text.length && horizontalSpace.test(text[next])) next++;
  let previous = offset - 1;
  while (previous >= 0 && horizontalSpace.test(text[previous])) previous--;
  const before = text.charAt(previous);
  const after = text.charAt(next);
  if (trailingPunctuation.test(before) || leadingPunctuation.test(after)) return false;
  // §5.1.9. A full-width separator, or a slash next to a Chinese item, stays off both edges.
  if (before === '／' || after === '／') return false;
  const slash = before === '/' ? previous : after === '/' ? next : -1;
  if (slash !== -1 && (/[\p{Script=Han}）》】]/u.test(text.charAt(slash - 1)) ||
    /[\p{Script=Han}（《【]/u.test(text.charAt(slash + 1)))) return false;
  if (after === '～' || after === '-' || after === '－' || (after === '—' && text[next + 1] !== '—')) return false;
  if ((left === '…' || left === '—') && right === left) return false;
  // 禁止把成对行内 Markdown 界定符（** / *** / == / ~~）从中间劈开
  if ((left === '*' || left === '=' || left === '~') && right === left) return false;
  // 禁止把任意 [^数字] 脚注标记从中间劈开
  const markerStart = text.lastIndexOf('[^', offset - 1);
  if (markerStart >= 0) {
    const markerEnd = text.indexOf(']', markerStart + 2);
    if (markerEnd > markerStart + 2 && /^\d+$/.test(text.slice(markerStart + 2, markerEnd)) && offset <= markerEnd) {
      return false;
    }
  }
  return true;
}
