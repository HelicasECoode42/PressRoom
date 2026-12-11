import { describe, expect, it } from 'vitest';
import { calculateGridMetrics, estimateSpineMm } from '../grid/gridCalculator';
import {
  createBuiltinTemplates,
  createStandardStyle,
  detectMissingFonts,
  matchesPageScope,
  mergePartialTemplate,
} from '../style/presets';
import { escapeTypstText, renderInlineToTypst } from '../text/escaper';
import { inspectBlocksGB15834, splitMarkdownToChapters } from '../text/textCleaner';
import { generateTypstSource } from '../typst/generator';
import type { BookProject, ContentBlock } from '../schema/types';

describe('PressRoom L3 Core Domain', () => {
  it('calculates fixed bleed + auto-fill charsPerLine when body font shrinks', () => {
    const style = createStandardStyle();
    const g95 = calculateGridMetrics(style);
    expect(g95.sheetWidthMm).toBe(154); // 148 + 3*2 fixed
    expect(g95.typeBoxWidthMm).toBe(107); // 148 - 23 - 18
    expect(g95.charsPerLine).toBe(31);
    expect(g95.insideUnsafe).toBe(false);

    // 缩小正文字号后，同一个版心大格子应自动多容纳字数
    style.roles.body.fontSizePt = 8;
    const g80 = calculateGridMetrics(style);
    expect(g80.typeBoxWidthMm).toBe(107);
    expect(g80.charsPerLine).toBeGreaterThan(g95.charsPerLine);
    expect(estimateSpineMm(132, 'dowling', 80)).toBe(7.5);
  });

  it('escapes dangerous Typst syntax tokens safely', () => {
    const escaped = escapeTypstText('@user #tag $100 [note] *bold* ~wave~');
    expect(escaped).toBe('\\@user \\#tag \\$100 \\[note\\] \\*bold\\* \\~wave\\~');
    const inline = renderInlineToTypst('她说**重要**[^1]', { strongColor: '#970101' });
    expect(inline).toContain('#text(fill: rgb("#970101"), weight: "bold")[重要]');
    expect(inline).toContain('#footnote[');
  });

  it('enforces GB/T 15834-2011 rules and exempts 4.8.3.5 multi-paragraph quotes', () => {
    const blocks: ContentBlock[] = [
      { id: '1', type: 'paragraph', raw: '“第一段独立引文。' },
      { id: '2', type: 'paragraph', raw: '“第二段独立引文结束。”' },
      { id: '3', type: 'paragraph', raw: '　这里有苹果、橘子……等，太厉害了!!!!' },
    ];
    const issues = inspectBlocksGB15834(blocks);
    expect(issues.some((i) => i.ruleCode === 'GB-482')).toBe(false);
    expect(issues.some((i) => i.ruleCode === 'WS-EDGE')).toBe(true);
    expect(issues.some((i) => i.ruleCode === 'GB-A92')).toBe(true);
    expect(issues.some((i) => i.ruleCode === 'GB-4333')).toBe(true);
  });

  it('filters pages by master class and detects missing fonts with safe fallback', () => {
    expect(
      matchesPageScope(
        { masterClasses: ['chapter-opener'], excludePages: [5] },
        { pageNumber: 3, masterClass: 'chapter-opener' },
      ),
    ).toBe(true);
    expect(
      matchesPageScope(
        { masterClasses: ['chapter-opener'], excludePages: [5] },
        { pageNumber: 5, masterClass: 'chapter-opener' },
      ),
    ).toBe(false);

    const style = createStandardStyle();
    style.roles.chapterTitle.fontId = 'private-custom-font';
    const { sanitizedStyle, missing } = detectMissingFonts(
      style,
      new Set(['source-han-serif-sc', 'lxgw-wenkai']),
    );
    expect(missing).toHaveLength(1);
    expect(missing[0].requestedFontId).toBe('private-custom-font');
    expect(sanitizedStyle.roles.chapterTitle.fontId).toBe('source-han-serif-sc');
  });

  it('supports partial template apply and generates valid Typst source for anthologies', () => {
    const [stdTpl, routeTpl] = createBuiltinTemplates();
    const merged = mergePartialTemplate(
      stdTpl.styleSnapshot,
      stdTpl.decorLayers,
      routeTpl,
      { paperAndMargins: false, rolesAndFonts: true, headerFooterAndBreak: false, decorLayers: false },
    );
    expect(merged.style.typography.accentColor).toBe('#970101');
    expect(merged.style.margins.outsideMm).toBe(18); // preserved

    const parsed = splitMarkdownToChapters('# 第一章\n\n## 01 起点\n\n正文段落。\n\n----\n\n转场后段落。', '未命名');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].blocks).toHaveLength(4);

    const project: BookProject = {
      id: 'bk-1',
      schemaVersion: 1,
      createdAt: 0,
      updatedAt: 0,
      isAnthology: true,
      meta: { title: '测试合志', author: '编辑部' },
      chapterOrder: ['ch-1'],
      chapters: {
        'ch-1': { id: 'ch-1', kind: 'chapter', number: 'I', title: '第一章', author: '作者甲', tags: [], wordCount: 10 },
      },
      style: merged.style,
      decorLayers: merged.decorLayers,
      snapshots: [],
    };
    const typ = generateTypstSource(project, { 'ch-1': parsed[0].blocks }, { includeBleed: true });
    expect(typ).toContain('width: 154mm');
    expect(typ).toContain('binding: left');
    expect(typ).toContain('Noto Serif CJK SC');
    expect(typ).toContain('above: 18pt, below: 10pt');
    expect(typ).toContain('not is-opener');
    expect(typ).toContain('文 / 作者甲');
    expect(typ).toContain('#scene-break()');

    // 骑马钉应移除中缝内侧出血：148 + 3 = 151mm
    const saddleProject: BookProject = {
      ...project,
      style: { ...project.style, paper: { ...project.style.paper, binding: 'saddle-stitch' } },
    };
    const saddleTyp = generateTypstSource(saddleProject, { 'ch-1': parsed[0].blocks }, { includeBleed: true });
    expect(saddleTyp).toContain('width: 151mm');
  });
});
