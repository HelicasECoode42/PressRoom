/**
 * Typst 全字符防注入转义器：
 * 确保任何颜文字、@ID、#标签、$价格、~语气词、方括号等永不破坏 Typst 语法树。
 */
const TYPST_SPECIAL = /[\\#$@[\]*_<>~`]/g;

export function escapeTypstText(input: string): string {
  return input.replace(TYPST_SPECIAL, (ch) => `\\${ch}`);
}

/**
 * 将块内活预览行内标记（**加粗**、[^1] 脚注）安全编译为 Typst 标记，其余字符严格转义。
 */
export function renderInlineToTypst(
  raw: string,
  opts?: { footnoteText?: string; strongColor?: string },
): string {
  const tokens: string[] = [];
  const regex = /(\*\*[^*]+\*\*|\[\^\d+\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(escapeTypstText(raw.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const inner = escapeTypstText(token.slice(2, -2));
      if (opts?.strongColor) {
        tokens.push(`#text(fill: rgb("${opts.strongColor}"), weight: "bold")[${inner}]`);
      } else {
        tokens.push(`*${inner}*`);
      }
    } else if (token.startsWith('[^')) {
      const note = escapeTypstText(opts?.footnoteText ?? '注：此处为脚注内容');
      tokens.push(`#footnote[${note}]`);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < raw.length) {
    tokens.push(escapeTypstText(raw.slice(lastIndex)));
  }

  return tokens.join('');
}
