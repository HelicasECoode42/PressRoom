const partners: Record<string, string> = {
  '“': '”', '‘': '’', '（': '）', '〔': '〕', '【': '】', '《': '》', '〈': '〉',
};
const endings = new Set(Object.values(partners));

/** Offsets use UTF-16, as do paragraph slices in the preview. */
export function inspectPairs(text: string, continuesQuote: boolean) {
  const stack: { mark: string; offset: number }[] = [];
  const findings: { ruleCode: string; offset: number; message: string }[] = [];
  const report = (mark: string, offset: number, message: string) => {
    const ruleCode = '“”‘’'.includes(mark) ? 'GB-482' : '《》〈〉'.includes(mark) ? 'GB-4152' : 'GB-492';
    findings.push({ ruleCode, offset, message });
  };
  for (let offset = 0; offset < text.length; offset++) {
    const mark = text[offset];
    if (partners[mark]) {
      const outer = stack[stack.length - 1];
      if (outer?.mark === mark && (mark === '《' || mark === '“')) {
        findings.push({
          ruleCode: mark === '“' ? 'GB-4834' : 'GB-41534', offset,
          message: mark === '“' ? '双引号内又开了双引号，请核对内层是否应使用单引号。' : '双书名号内又开了双书名号，请核对内层是否应使用单书名号。',
        });
      }
      stack.push({ mark, offset });
    } else if (endings.has(mark)) {
      // A typographic apostrophe between Latin letters belongs to the word.
      if (mark === '’' && /[A-Za-z]/.test(text.charAt(offset - 1)) && /[A-Za-z]/.test(text.charAt(offset + 1))) continue;
      const open = stack[stack.length - 1];
      if (open && partners[open.mark] === mark) stack.pop();
      else report(mark, offset, open ? `遇到「${mark}」时，「${open.mark}」还没有闭合，请核对嵌套顺序。` : `「${mark}」缺少对应的前标号。`);
    }
  }
  for (const { mark, offset } of stack) {
    if (continuesQuote && mark === '“' && offset === text.search(/\S/u)) continue;
    report(mark, offset, `「${mark}」缺少对应的「${partners[mark]}」。`);
  }
  return findings;
}
