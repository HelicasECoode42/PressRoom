import { describe, expect, it } from 'vitest';
import { parseInlineSpans, renderInlineSliceToHtml } from '../text/inlineMarkdown';
import { renderInlineToTypst } from '../text/escaper';
import { allowsColumnBreak } from '../text/lineBreak';

const htmlOpts = {
  bodyPx: 12,
  strongClass: 'font-serif-sc',
  strongScaleEm: 0.85,
  strongWeight: 700,
  strongColor: '#15803d',
  accentColor: '#970101',
  showFootnote: true,
  footnoteStyle: 'circled' as const,
  escapeHtml: (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
};

describe('inlineMarkdown shared tokenizer', () => {
  it('preserves bold and italic styling when a paragraph is sliced mid-span across pages', () => {
    const raw = '**前半页加粗文字后半页继续加粗**普通尾句';
    const cut = 8; // 故意切在加粗区间中间（不含闭合 **）
    const page1 = renderInlineSliceToHtml(raw, 0, cut, htmlOpts);
    const page2 = renderInlineSliceToHtml(raw, cut, raw.length, htmlOpts);

    expect(page1).toContain('<strong');
    expect(page1).toContain('前半页加粗文字'.slice(0, 6));
    expect(page1).not.toContain('**');

    expect(page2).toContain('<strong');
    expect(page2).toContain('后半页继续加粗');
    expect(page2).toContain('普通尾句');
    expect(page2).not.toContain('**');
  });

  it('supports nested inline styles consistently in both HTML and Typst', () => {
    const raw = '这里有***加粗斜体***和==**高亮加粗**==以及**加粗里*斜体***。';
    const spans = parseInlineSpans(raw);
    expect(spans.some((s) => s.kind === 'text' && s.text === '加粗斜体' && s.style.bold && s.style.italic)).toBe(true);
    expect(spans.some((s) => s.kind === 'text' && s.text === '高亮加粗' && s.style.bold && s.style.highlight)).toBe(true);

    expect(spans).toContainEqual(expect.objectContaining({ text: '斜体', style: { bold: true, italic: true } }));
    const typ = renderInlineToTypst(raw, { strongColor: '#15803d' });
    expect(typ).toContain('#text(fill: rgb("#15803d"), weight: "bold")[#emph[加粗斜体]]');
    expect(typ).toContain('#highlight(fill: rgb("#fef08a"))[高亮加粗]');
  });

  it('leaves stray asterisks and math expressions untouched as plain text', () => {
    const raw = '计算 3 * 4 = 12，以及一个未闭合的 *星号';
    expect(renderInlineToTypst(raw)).toBe('计算 3 \\* 4 = 12，以及一个未闭合的 \\*星号');
    expect(renderInlineSliceToHtml(raw, 0, raw.length, htmlOpts)).not.toContain('<em>');
  });

  it('prevents column breaks from splitting markdown delimiters or multi-digit footnote markers', () => {
    expect(allowsColumnBreak('文字**加粗**', 3, '*', '*')).toBe(false);
    expect(allowsColumnBreak('文字==高亮==', 3, '=', '=')).toBe(false);
    expect(allowsColumnBreak('文字~~删除~~', 3, '~', '~')).toBe(false);
    expect(allowsColumnBreak('文字[^12]后文', 5, '1', '2')).toBe(false);
    expect(allowsColumnBreak('文字[^12]后文', 7, ']', '后')).toBe(true);
  });
});
