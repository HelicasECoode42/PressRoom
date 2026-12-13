/**
 * Typst 全字符防注入转义器：
 * 确保任何颜文字、@ID、#标签、$价格、~语气词、方括号等永不破坏 Typst 语法树。
 */
const TYPST_SPECIAL = /[\\#$@[\]*_<>~`]/g;
export const SAMPLE_FOOTNOTE = '示例脚注';

export function escapeTypstText(input: string): string {
  return input.replace(TYPST_SPECIAL, (ch) => `\\${ch}`);
}

/**
 * 将块内活预览行内标记（**加粗**、*斜体*、==高亮==、~~删除线~~、[^1] 脚注）安全编译为 Typst 标记，其余字符严格转义。
 */
export function renderInlineToTypst(
  raw: string,
  opts?: { footnoteText?: string; showFootnote?: boolean; strongColor?: string; strongFont?: string; strongWeight?: string; strongSizePt?: number },
): string {
  const tokens: string[] = [];
  const regex = /(\*\*[^*]+\*\*|==[^=]+==|~~[^~]+~~|\*[^*\n]+\*|\[\^\d+\]|…{2,}|—{2,})/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(escapeTypstText(raw.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const inner = escapeTypstText(token.slice(2, -2)).replace(/…{2,}|—{2,}/g, '#box[$&]');
      if (opts?.strongColor) {
        const font = opts.strongFont ? `, font: ${opts.strongFont}` : '';
        const size = opts.strongSizePt === undefined ? '' : `, size: ${opts.strongSizePt}pt`;
        tokens.push(`#text(fill: rgb("${opts.strongColor}"), weight: "${opts.strongWeight ?? 'bold'}"${font}${size})[${inner}]`);
      } else {
        tokens.push(`*${inner}*`);
      }
    } else if (token.startsWith('==') && token.endsWith('==')) {
      const inner = escapeTypstText(token.slice(2, -2)).replace(/…{2,}|—{2,}/g, '#box[$&]');
      tokens.push(`#highlight(fill: rgb("#fef08a"))[${inner}]`);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const inner = escapeTypstText(token.slice(2, -2)).replace(/…{2,}|—{2,}/g, '#box[$&]');
      tokens.push(`#strike[${inner}]`);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const inner = escapeTypstText(token.slice(1, -1)).replace(/…{2,}|—{2,}/g, '#box[$&]');
      tokens.push(`#emph[${inner}]`);
    } else if (token.startsWith('[^')) {
      if (opts?.showFootnote !== false) {
        const note = escapeTypstText(opts?.footnoteText ?? SAMPLE_FOOTNOTE);
        tokens.push(`#footnote[${note}]`);
      }
    } else {
      tokens.push(`#box[${token}]`);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < raw.length) {
    tokens.push(escapeTypstText(raw.slice(lastIndex)));
  }

  return tokens.join('');
}
