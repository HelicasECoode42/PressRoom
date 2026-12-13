/**
 * 共享行内 Markdown 解析器与渲染器（预览分页与 Typst PDF 的唯一真相源）：
 * - 先对整段原始文本解析成带 UTF-16 偏移 [start, end] 的样式片段流（支持嵌套：**加粗**、*斜体*、==高亮==、~~删除线~~、[^n] 脚注）；
 * - 跨页切片渲染时基于整段解析结果裁剪 [sliceStart, sliceEnd]，因此：
 *   1) 跨页加粗/斜体永不掉渲染、永不露出裸星号；
 *   2) 分页二分测高时，前缀切片天然继承外层样式，高度函数严格单调递增；
 *   3) 预览与 Typst PDF 共用同一套语法解析，嵌套标记与未闭合符号行为完全一致。
 */

export interface InlineStyleFlags {
  bold?: boolean;
  italic?: boolean;
  highlight?: boolean;
  strike?: boolean;
}

export type InlineSpan =
  | { kind: 'text'; start: number; end: number; text: string; style: InlineStyleFlags }
  | { kind: 'footnote'; start: number; end: number; num: number; style: InlineStyleFlags };

function findClosingDelimiter(raw: string, from: number, end: number, delim: string): number {
  let i = from;
  while (i <= end - delim.length) {
    if (delim === '*' && raw[i] === '\n') return -1;
    if (raw.startsWith(delim, i)) {
      // 单星号斜体不能把 ** 当成闭合单星号
      if (delim === '*' && raw[i + 1] === '*') {
        i += 2;
        continue;
      }
      if (i > from) return i;
    }
    i++;
  }
  return -1;
}

function parseRange(
  raw: string,
  from: number,
  to: number,
  style: InlineStyleFlags,
  out: InlineSpan[],
): void {
  let i = from;
  let textStart = from;

  const flushText = (endIdx: number) => {
    if (endIdx > textStart) {
      out.push({
        kind: 'text',
        start: textStart,
        end: endIdx,
        text: raw.slice(textStart, endIdx),
        style: { ...style },
      });
    }
  };

  while (i < to) {
    // 1. 脚注标记 [^1], [^12]
    if (raw[i] === '[' && raw[i + 1] === '^') {
      let j = i + 2;
      while (j < to && raw[j] >= '0' && raw[j] <= '9') j++;
      if (j > i + 2 && j < to && raw[j] === ']') {
        flushText(i);
        out.push({
          kind: 'footnote',
          start: i,
          end: j + 1,
          num: Number(raw.slice(i + 2, j)),
          style: { ...style },
        });
        i = j + 1;
        textStart = i;
        continue;
      }
    }

    // 2. 三星号 ***加粗斜体***
    if (!style.bold && !style.italic && raw.startsWith('***', i)) {
      const close = findClosingDelimiter(raw, i + 3, to, '***');
      if (close > i + 3) {
        flushText(i);
        parseRange(raw, i + 3, close, { ...style, bold: true, italic: true }, out);
        i = close + 3;
        textStart = i;
        continue;
      }
    }

    // 3. 双星号 **加粗**
    if (!style.bold && raw.startsWith('**', i)) {
      const close = findClosingDelimiter(raw, i + 2, to, '**');
      if (close > i + 2) {
        flushText(i);
        parseRange(raw, i + 2, close, { ...style, bold: true }, out);
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    // 4. 双等号 ==高亮==
    if (!style.highlight && raw.startsWith('==', i)) {
      const close = findClosingDelimiter(raw, i + 2, to, '==');
      if (close > i + 2) {
        flushText(i);
        parseRange(raw, i + 2, close, { ...style, highlight: true }, out);
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    // 5. 双波浪 ~~删除线~~
    if (!style.strike && raw.startsWith('~~', i)) {
      const close = findClosingDelimiter(raw, i + 2, to, '~~');
      if (close > i + 2) {
        flushText(i);
        parseRange(raw, i + 2, close, { ...style, strike: true }, out);
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    // 6. 单星号 *斜体*（避免把数学乘号 `3 * 4` 误判为斜体：开星号后不能紧跟空白）
    if (!style.italic && raw[i] === '*' && raw[i + 1] !== '*' && i + 1 < to && !/\s/.test(raw[i + 1])) {
      const close = findClosingDelimiter(raw, i + 1, to, '*');
      if (close > i + 1 && !/\s/.test(raw[close - 1])) {
        flushText(i);
        parseRange(raw, i + 1, close, { ...style, italic: true }, out);
        i = close + 1;
        textStart = i;
        continue;
      }
    }

    i++;
  }

  flushText(to);
}

/** 将整段原始文本解析为带偏移的样式片段流 */
export function parseInlineSpans(raw: string): InlineSpan[] {
  const out: InlineSpan[] = [];
  parseRange(raw, 0, raw.length, {}, out);
  return out;
}

export interface HtmlSliceRenderOptions {
  bodyPx: number;
  strongClass: string;
  strongScaleEm: number;
  strongWeight: number;
  strongColor: string;
  accentColor: string;
  showFootnote: boolean;
  footnoteStyle: 'circled' | 'bracket';
  escapeHtml: (s: string) => string;
}

const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];

/**
 * 基于已解析的整段 spans 渲染任意切片 [sliceStart, sliceEnd] 为安全 HTML。
 * 跨页切断成对标记时自动保留外层加粗/斜体/高亮/删除线样式。
 */
export function renderSpansSliceToHtml(
  spans: InlineSpan[],
  sliceStart: number,
  sliceEnd: number,
  opts: HtmlSliceRenderOptions,
): string {
  const parts: string[] = [];
  for (const span of spans) {
    if (span.end <= sliceStart) continue;
    if (span.start >= sliceEnd) break;

    if (span.kind === 'footnote') {
      if (span.start >= sliceStart && opts.showFootnote) {
        const mark =
          opts.footnoteStyle === 'circled'
            ? (CIRCLED_NUMS[span.num - 1] ?? `(${span.num})`)
            : `[${span.num}]`;
        parts.push(
          `<sup style="font-size:${(opts.bodyPx * 0.72).toFixed(1)}px;color:${opts.accentColor}">${mark}</sup>`,
        );
      }
      continue;
    }

    const s = Math.max(span.start, sliceStart);
    const e = Math.min(span.end, sliceEnd);
    if (e <= s) continue;
    const sub = span.text.slice(s - span.start, e - span.start);
    let html = opts.escapeHtml(sub).replace(/…{2,}|—{2,}/g, '<span style="white-space:nowrap">$&</span>');

    if (span.style.italic) html = `<em>${html}</em>`;
    if (span.style.strike) html = `<del>${html}</del>`;
    if (span.style.highlight) {
      html = `<mark style="background:#fef08a;color:inherit;padding:0 1px;border-radius:2px">${html}</mark>`;
    }
    if (span.style.bold) {
      html = `<strong class="${opts.strongClass}" style="font-size:${opts.strongScaleEm}em;line-height:1;font-weight:${opts.strongWeight};color:${opts.strongColor}">${html}</strong>`;
    }
    parts.push(html);
  }
  return parts.join('');
}

export function renderInlineSliceToHtml(
  fullRaw: string,
  sliceStart: number,
  sliceEnd: number,
  opts: HtmlSliceRenderOptions,
): string {
  return renderSpansSliceToHtml(parseInlineSpans(fullRaw), sliceStart, sliceEnd, opts);
}
