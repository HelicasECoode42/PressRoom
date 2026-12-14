import { Fragment, type ReactNode } from 'react';
import {
  footnoteMark,
  parseInlineSpans,
  type HtmlSliceRenderOptions,
} from '../../core/text/inlineMarkdown';

export type InlineRenderStyle = Omit<HtmlSliceRenderOptions, 'escapeHtml'>;

const PUNCT_RUN = /…{2,}|—{2,}/g;

function appendTextWithNoWrapRuns(parent: Node, text: string) {
  let last = 0;
  for (const m of text.matchAll(PUNCT_RUN)) {
    const idx = m.index ?? 0;
    if (idx > last) parent.appendChild(document.createTextNode(text.slice(last, idx)));
    const span = document.createElement('span');
    span.style.whiteSpace = 'nowrap';
    span.textContent = m[0];
    parent.appendChild(span);
    last = idx + m[0].length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

/**
 * 使用 DOM API（createTextNode + createElement）安全构建行内样式切片，
 * 彻底绕开 HTML 字符串拼接与 innerHTML 解析器。
 */
export function renderInlineSliceToFragment(
  fullRaw: string,
  sliceStart: number,
  sliceEnd: number,
  opts: InlineRenderStyle,
): DocumentFragment {
  const frag = document.createDocumentFragment();
  const spans = parseInlineSpans(fullRaw);
  for (const span of spans) {
    if (span.end <= sliceStart) continue;
    if (span.start >= sliceEnd) break;

    if (span.kind === 'footnote') {
      if (span.start >= sliceStart && opts.showFootnote) {
        const sup = document.createElement('sup');
        sup.style.fontSize = `${(opts.bodyPx * 0.72).toFixed(1)}px`;
        sup.style.color = opts.accentColor;
        sup.textContent = footnoteMark(span.num, opts.footnoteStyle);
        frag.appendChild(sup);
      }
      continue;
    }

    const s = Math.max(span.start, sliceStart);
    const e = Math.min(span.end, sliceEnd);
    if (e <= s) continue;
    const sub = span.text.slice(s - span.start, e - span.start);

    const inner = document.createDocumentFragment();
    appendTextWithNoWrapRuns(inner, sub);

    let node: Node = inner;
    if (span.style.italic) {
      const em = document.createElement('em');
      em.appendChild(node);
      node = em;
    }
    if (span.style.strike) {
      const del = document.createElement('del');
      del.appendChild(node);
      node = del;
    }
    if (span.style.highlight) {
      const mark = document.createElement('mark');
      mark.style.background = '#fef08a';
      mark.style.color = 'inherit';
      mark.style.padding = '0 1px';
      mark.style.borderRadius = '2px';
      mark.appendChild(node);
      node = mark;
    }
    if (span.style.bold) {
      const strong = document.createElement('strong');
      if (opts.strongClass) strong.className = opts.strongClass;
      strong.style.fontSize = `${opts.strongScaleEm}em`;
      strong.style.lineHeight = '1';
      strong.style.fontWeight = String(opts.strongWeight);
      strong.style.color = opts.strongColor;
      strong.appendChild(node);
      node = strong;
    }
    frag.appendChild(node);
  }
  return frag;
}

function renderReactTextWithNoWrapRuns(text: string, keyPrefix: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(PUNCT_RUN)) {
    const idx = m.index ?? 0;
    if (idx > last) parts.push(text.slice(last, idx));
    parts.push(
      <span key={`${keyPrefix}-p${i++}`} style={{ whiteSpace: 'nowrap' }}>
        {m[0]}
      </span>,
    );
    last = idx + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length === 1 ? parts[0] : parts;
}

/**
 * 纯 React 节点行内 Markdown 渲染器（零 dangerouslySetInnerHTML）。
 */
export function InlineMarkdownSlice({
  raw,
  sliceStart = 0,
  sliceEnd = raw.length,
  styleOpts,
}: {
  raw: string;
  sliceStart?: number;
  sliceEnd?: number;
  styleOpts: InlineRenderStyle;
}) {
  const spans = parseInlineSpans(raw);
  const nodes: ReactNode[] = [];
  let idx = 0;

  for (const span of spans) {
    if (span.end <= sliceStart) continue;
    if (span.start >= sliceEnd) break;
    const key = `s-${idx++}`;

    if (span.kind === 'footnote') {
      if (span.start >= sliceStart && styleOpts.showFootnote) {
        nodes.push(
          <sup
            key={key}
            style={{
              fontSize: `${(styleOpts.bodyPx * 0.72).toFixed(1)}px`,
              color: styleOpts.accentColor,
            }}
          >
            {footnoteMark(span.num, styleOpts.footnoteStyle)}
          </sup>,
        );
      }
      continue;
    }

    const s = Math.max(span.start, sliceStart);
    const e = Math.min(span.end, sliceEnd);
    if (e <= s) continue;
    const sub = span.text.slice(s - span.start, e - span.start);

    let el: ReactNode = renderReactTextWithNoWrapRuns(sub, key);
    if (span.style.italic) el = <em>{el}</em>;
    if (span.style.strike) el = <del>{el}</del>;
    if (span.style.highlight) {
      el = (
        <mark style={{ background: '#fef08a', color: 'inherit', padding: '0 1px', borderRadius: '2px' }}>
          {el}
        </mark>
      );
    }
    if (span.style.bold) {
      el = (
        <strong
          className={styleOpts.strongClass}
          style={{
            fontSize: `${styleOpts.strongScaleEm}em`,
            lineHeight: 1,
            fontWeight: styleOpts.strongWeight,
            color: styleOpts.strongColor,
          }}
        >
          {el}
        </strong>
      );
    }
    nodes.push(<Fragment key={key}>{el}</Fragment>);
  }

  return <>{nodes}</>;
}
