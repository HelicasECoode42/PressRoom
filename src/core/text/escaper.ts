import { footnoteMark, parseInlineSpans } from './inlineMarkdown';

/**
 * Typst 全字符防注入转义器：
 * 确保任何颜文字、@ID、#标签、$价格、~语气词、方括号等永不破坏 Typst 语法树。
 */
const TYPST_SPECIAL = /[\\#$@[\]*_<>~`]/g;


export function escapeTypstText(input: string): string {
  return input.replace(TYPST_SPECIAL, (ch) => `\\${ch}`);
}

/**
 * 将块内活预览行内标记（**加粗**、*斜体*、==高亮==、~~删除线~~、[^1] 脚注，含嵌套）
 * 通过共享 inlineMarkdown 解析器安全编译为 Typst 标记，其余字符严格转义。
 */
export function renderInlineToTypst(
  raw: string,
  opts?: { footnotes?: Record<string, string>; footnoteStyle?: "bracket" | "circled"; showFootnote?: boolean; strongColor?: string; strongFont?: string; strongWeight?: string; strongSizePt?: number },
): string {
  const spans = parseInlineSpans(raw);
  const parts: string[] = [];

  for (const span of spans) {
    if (span.kind === 'footnote') {
      if (opts?.showFootnote !== false) {
        const note = opts?.footnotes?.[span.num];
        const mark = escapeTypstText(footnoteMark(span.num, opts?.footnoteStyle ?? 'circled'));
        parts.push(note
          ? '#footnote(numbering: n => [' + mark + '])[' + escapeTypstText(note) + ']'
          : '#super[' + mark + ']');
      }
      continue;
    }

    let out = escapeTypstText(span.text).replace(/…{2,}|—{2,}/g, '#box[$&]');
    if (span.style.italic) out = `#emph[${out}]`;
    if (span.style.strike) out = `#strike[${out}]`;
    if (span.style.highlight) out = `#highlight(fill: rgb("#fef08a"))[${out}]`;
    if (span.style.bold) {
      if (opts?.strongColor) {
        const font = opts.strongFont ? `, font: ${opts.strongFont}` : '';
        const size = opts.strongSizePt === undefined ? '' : `, size: ${opts.strongSizePt}pt`;
        out = `#text(fill: rgb("${opts.strongColor}"), weight: "${opts.strongWeight ?? 'bold'}"${font}${size})[${out}]`;
      } else {
        out = `*${out}*`;
      }
    }
    parts.push(out);
  }

  return parts.join('');
}
