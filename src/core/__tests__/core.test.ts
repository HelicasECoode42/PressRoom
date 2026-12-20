import { describe, expect, it } from 'vitest';
import { calculateGridMetrics, estimateSpineMm } from '../grid/gridCalculator';
import { buildFrontMatterSlots, pageViews } from '../grid/pageViews';
import { colophonUsesTocVerso, describeColophonPlacement } from '../print/colophon';
import { countBodyWords } from '../text/wordCount';
import { allowsColumnBreak } from '../text/lineBreak';
import {
  createBuiltinTemplates,
  createStandardStyle,
  detectMissingFonts,
  matchesPageScope,
  mergePartialTemplate,
} from '../style/presets';
import { escapeTypstText, renderInlineToTypst } from '../text/escaper';
import { fixPunctuationFormatting, inspectBlocksGB15834, splitMarkdownToChapters } from '../text/textCleaner';
import { generateTypstSource } from '../typst/generator';
import type { BookProject, ContentBlock } from '../schema/types';

describe('PressRoom L3 Core Domain', () => {
  it('accepts an opening ellipsis and preserves both six and twelve dot marks', () => {
    const text = ['……我想起来了。', '…………', '“……”', '……等我回来。'];
    expect(inspectBlocksGB15834(text.map((raw, i) => ({ id: String(i), type: 'paragraph', raw })))).toEqual([]);
    expect(allowsColumnBreak('……我', 1, '…', '…')).toBe(false);
    expect(allowsColumnBreak('文字……', 2, '字', '…')).toBe(true);
    expect(renderInlineToTypst('……文字')).toBe('#box[……]文字');
    expect(renderInlineToTypst('正文[^1]')).toBe('正文#super[①]');
    const [{blocks}] = splitMarkdownToChapters('正文[^7]\n\n[^7]: 真实注释', '章');
    expect(blocks).toHaveLength(1);
    expect(renderInlineToTypst(blocks[0].raw, blocks[0])).toContain('⑦])[真实注释]');
    expect(renderInlineToTypst('正文[^1]', { showFootnote: false })).toBe('正文');
    expect(renderInlineToTypst('我==凌晨==才到家')).toContain('#highlight(fill: rgb("#fef08a"))[凌晨]');
    expect(renderInlineToTypst('*斜体*与~~删除线~~')).toBe('#emph[斜体]与#strike[删除线]');
  });

  it('combines safe edits on the same paragraph and leaves contextual wording alone', () => {
    const block: ContentBlock = { id: 'body', type: 'paragraph', raw: '　他说...好吧……等！！！！ ABC...DEF　' };
    expect(fixPunctuationFormatting(block).raw).toBe('他说……好吧……等！！！！ ABC...DEF');
  });
  it('flags only an orphaned closing mark at a paragraph start and guards column boundaries', () => {
    const issues = inspectBlocksGB15834([
      { id: 'orphan', type: 'paragraph', raw: '，然后继续。' },
      { id: 'opening', type: 'paragraph', raw: '“你好。”' },
      { id: 'normal', type: 'paragraph', raw: '前言，后文。' },
    ]);
    expect(issues.map(({ blockId, ruleCode }) => [blockId, ruleCode])).toEqual([['orphan', 'PUNCT-START']]);
    expect(allowsColumnBreak('文字，后文', 2, '字', '，')).toBe(false);
    expect(allowsColumnBreak('文字　，后文', 2, '字', '　')).toBe(false);
    expect(fixPunctuationFormatting({ id: 'p', type: 'paragraph', raw: '，然后继续。' }).raw).toBe('，然后继续。');
    expect(inspectBlocksGB15834([{ id: 'p', type: 'paragraph', raw: '文字\r\n　，后文' }]))
      .toEqual([expect.objectContaining({ ruleCode: 'PUNCT-START', offset: 5 })]);
    expect(allowsColumnBreak('文字（后文）', 3, '（', '后')).toBe(false);
    expect(allowsColumnBreak('文字[^1]后文', 4, '^', '1')).toBe(false);
    expect(allowsColumnBreak('文字，后文', 3, '，', '后')).toBe(true);
  });
  it('distinguishes repeated manuscript punctuation from layout break restrictions', () => {
    const raw = '甲，，乙。。丙？！丁……';
    const block: ContentBlock = { id: 'body', type: 'paragraph', raw };
    expect(inspectBlocksGB15834([block]).map(({ ruleCode, offset }) => [ruleCode, offset]))
      .toEqual([['PUNCT-REPEAT', 1], ['PUNCT-REPEAT', 4]]);
    expect(fixPunctuationFormatting(block).raw).toBe(raw);

    const canBreak = (text: string, offset: number) =>
      allowsColumnBreak(text, offset, text[offset - 1], text[offset]);
    for (const mark of '。，、；：？！）》】〕”’］﹞·－～') {
      expect(canBreak(`甲　${mark}乙`, 1), mark).toBe(false);
    }
    for (const mark of '（《【〔“‘［﹝') {
      expect(canBreak(`甲${mark}　乙`, 3), mark).toBe(false);
    }
    expect(canBreak('《甲》/《乙》', 3)).toBe(false);
    expect(canBreak('《甲》/《乙》', 4)).toBe(false);
    expect(canBreak('A/B', 2)).toBe(true);
    expect(canBreak('甲……乙', 1)).toBe(true);
    expect(canBreak('甲——乙', 1)).toBe(true);
    expect(canBreak('甲——乙', 2)).toBe(false);
  });

  it('counts manuscript body without headings, punctuation, footnote markers or split surrogate pairs', () => {
    expect(countBodyWords([
      { id: 'title', type: 'section', raw: '不计小节标题' },
      { id: 'body', type: 'paragraph', raw: '你好𠮷，**PressRoom**[^1] ２０２６！' },
      { id: 'letter', type: 'letter', raw: 'Dear 读者！' },
    ])).toBe(8);
  });
  it.each([
    [1, false, true, true, 2, 5, 3],
    [1, true, true, true, 2, 9, 6],
    [1, true, true, false, 1, 8, 6],
    [1, false, false, false, 0, 4, 3],
    [3, false, true, true, 0, 3, 2],
    [6, true, true, true, 0, 2, 1],
  ] as const)('maps page seven for %i panels, single=%s, toc=%s, verso=%s',
    (panels, single, enabled, versoBlank, frontPages, count, seventhView) => {
      const toc = { ...createStandardStyle().toc, enabled, versoBlank };
      const views = pageViews(toc, panels, single);
      expect(views.frontPages).toBe(frontPages);
      expect(views.viewCount(7)).toBe(count);
      expect(views.viewForPage(7)).toBe(seventhView);
      if (views.twoPageBook) {
        // Two-page book spreads align as [null | P1], [P2 | P3], [P4 | P5]...
        expect(views.viewForPage(1)).toBe(0);
        expect(views.viewForPage(2)).toBe(1);
        expect(views.viewForPage(3)).toBe(1);
      } else {
        for (let i = 0; i < 7; i++) {
          const first = views.bodyIndex(views.viewForPage(frontPages + i + 1));
          expect(i).toBeGreaterThanOrEqual(first);
          expect(i).toBeLessThan(first + views.pagesPerView);
        }
      }
    });

  it('includes optional title page and blank verso in frontPages', () => {
    const base = createStandardStyle().toc;
    const withTitleVerso = pageViews({ ...base, enabled: true, versoBlank: true, titlePageEnabled: true, titlePageVersoBlank: true }, 1, false);
    expect(withTitleVerso.titlePages).toBe(2);
    expect(withTitleVerso.tocPages).toBe(2);
    expect(withTitleVerso.frontPages).toBe(4);
    expect(withTitleVerso.viewForPage(1)).toBe(0);
    expect(withTitleVerso.viewForPage(3)).toBe(1);
    expect(withTitleVerso.viewForPage(5)).toBe(2);
    expect(withTitleVerso.firstPageOfView(0)).toBe(1);
    expect(withTitleVerso.firstPageOfView(1)).toBe(2);
    expect(withTitleVerso.firstPageOfView(2)).toBe(4);
    expect(withTitleVerso.viewCount(4)).toBe(5);

    const withTitleOnly = pageViews({ ...base, enabled: true, versoBlank: true, titlePageEnabled: true, titlePageVersoBlank: false }, 1, false);
    expect(withTitleOnly.titlePages).toBe(1);
    expect(withTitleOnly.frontPages).toBe(3);

    const folded = pageViews({ ...base, enabled: true, titlePageEnabled: true }, 3, false);
    expect(folded.titlePages).toBe(0);
    expect(folded.frontPages).toBe(0);

    const colophonOn = {
      enabled: true,
      placement: 'toc-verso' as const,
      layout: 'minimal' as const,
      heading: '刊本信息',
      rows: [],
      notice: '',
    };
    const tocWithColophon = { ...base, enabled: true, versoBlank: true, titlePageEnabled: true, titlePageVersoBlank: true };
    expect(colophonUsesTocVerso(tocWithColophon, colophonOn, false)).toBe(true);
    expect(describeColophonPlacement(tocWithColophon, colophonOn, false)).toBe('目录背面');
    expect(buildFrontMatterSlots(tocWithColophon, colophonOn, false).map((s) => `${s.pageNumber}:${s.kind}`)).toEqual([
      '1:title',
      '2:title-verso',
      '3:toc',
      '4:colophon',
    ]);

    const tocNoVerso = { ...tocWithColophon, versoBlank: false };
    expect(colophonUsesTocVerso(tocNoVerso, colophonOn, false)).toBe(false);
    expect(buildFrontMatterSlots(tocNoVerso, colophonOn, false).map((s) => `${s.pageNumber}:${s.kind}`)).toEqual([
      '1:title',
      '2:title-verso',
      '3:toc',
      '4:colophon',
    ]);
    expect(pageViews(tocNoVerso, 1, false, colophonOn).frontPages).toBe(4);
  });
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
    expect(inline).toContain('#super[①]');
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

  it('locates crossed pairs and distinguishes nested titles and emphatic questions', () => {
    const inspect = (raw: string) => inspectBlocksGB15834([{ id: 'p', type: 'paragraph', raw }]);
    expect(inspect('“他读了《谈〈山〉》？！”')).toEqual([]);
    expect(inspect('《甲（乙》丙）')[0]).toMatchObject({ ruleCode: 'GB-4152', offset: 4 });
    expect(inspect('《甲《乙》》')[0]).toMatchObject({ ruleCode: 'GB-41534', offset: 2 });
    expect(inspect('真的？？？？你确定？！！').map(issue => issue.ruleCode)).toEqual(['GB-4233', 'GB-4334']);
    expect(allowsColumnBreak('是/否', 1, '是', '/')).toBe(false);
    expect(allowsColumnBreak('是/否', 2, '/', '否')).toBe(false);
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
    const hiddenAuthor = generateTypstSource({
      ...project, isAnthology: false, meta: { ...project.meta, hidePersonalByline: true },
    }, { 'ch-1': parsed[0].blocks });
    expect(hiddenAuthor).toContain('author: "编辑部"');
    expect(hiddenAuthor).not.toContain('文 / 编辑部');

    // 骑马钉应移除中缝内侧出血：148 + 3 = 151mm
    const saddleProject: BookProject = {
      ...project,
      style: { ...project.style, paper: { ...project.style.paper, binding: 'saddle-stitch' } },
    };
    const saddleTyp = generateTypstSource(saddleProject, { 'ch-1': parsed[0].blocks }, { includeBleed: true });
    expect(saddleTyp).toContain('width: 151mm');

    // B5 与 N 折页（3折 A4 展开 297×210mm）计算与导出断言
    const foldStyle = createStandardStyle();
    foldStyle.paper.size = 'fold';
    foldStyle.paper.foldPanels = 3;
    foldStyle.paper.foldSheetMm = { width: 297, height: 210 };
    const foldGrid = calculateGridMetrics(foldStyle);
    expect(foldGrid.isFold).toBe(true);
    expect(foldGrid.trimWidthMm).toBe(99);
    const foldTyp = generateTypstSource({ ...project, style: foldStyle }, { 'ch-1': parsed[0].blocks }, { includeBleed: true });
    expect(foldTyp).toContain('width: 303mm');
    expect(foldTyp).toContain('columns: 3');
  });

  it('preserves role alignments, template openers, poem/image blocks, botanical star SVG, and mirrorOddEven in Typst', () => {
    const style = createStandardStyle();
    style.templateId = 'editorial-sans';
    style.margins.mirrorOddEven = false;
    style.roles.body.align = 'right';
    style.roles.chapterNum.align = 'left';
    style.roles.chapterTitle.align = 'center';
    style.roles.chapterAuthor.align = 'right';
    style.roles.quote.align = 'center';
    style.roles.footnote.align = 'right';
    style.roles.chapterTitle.trackingEm = 0.2;
    style.roles.chapterTitle.offsetMm = { dx: 1.5, dy: -2 };

    const project: BookProject = {
      id: 'bk-parity',
      schemaVersion: 2,
      createdAt: 0,
      updatedAt: 0,
      isAnthology: false,
      meta: { title: '一致性测试', author: '作者' },
      chapterOrder: ['ch-1'],
      chapters: {
        'ch-1': { id: 'ch-1', kind: 'chapter', number: '第一章', title: '开篇', subtitle: '副标题', tags: [], wordCount: 20 },
      },
      style,
      decorLayers: [
        {
          id: 'd-top',
          name: '顶层',
          assetId: 'builtin:botanical',
          visible: true,
          locked: false,
          zLayer: 'underlay',
          zIndex: 5,
          xPct: 70,
          yPct: 12,
          sizeMm: 26,
          rotationDeg: 15,
          opacity: 0.25,
          scope: { masterClasses: ['chapter-opener'] },
        },
        {
          id: 'd-low',
          name: '底层',
          assetId: 'builtin:route-badge',
          visible: true,
          locked: false,
          zLayer: 'underlay',
          zIndex: 1,
          xPct: 10,
          yPct: 10,
          sizeMm: 20,
          rotationDeg: 0,
          opacity: 0.8,
          scope: { masterClasses: ['chapter-opener'] },
        },
      ],
      snapshots: [],
    };
    const blocks: ContentBlock[] = [
      { id: 'p1', type: 'paragraph', raw: '右对齐正文。' },
      { id: 'pm1', type: 'poem', raw: '第一句诗\n第二句诗' },
      { id: 'im1', type: 'image', raw: '', assetId: 'img-1', widthPercent: 60, caption: '插图说明' },
    ];
    const typ = generateTypstSource(project, { 'ch-1': blocks }, {
      includeBleed: true,
      blockImageMap: { im1: 'images/im1.png' },
    });

    // 不应再全局泄漏 #set align(right)
    expect(typ).not.toContain('#set align(right)');
    expect(typ).toContain('#align(right)[右对齐正文。]');
    // 关闭奇偶镜像时使用 left / right 边距
    expect(typ).toContain('left: 26mm, right: 21mm');
    // 模板装饰与副标题、offsetMm、trackingEm
    expect(typ).toContain('rect(width: 10mm, height: 0.7mm');
    expect(typ).toContain('副标题');
    expect(typ).toContain('move(dx: 1.5mm, dy: -2mm');
    expect(typ).toContain('tracking: 0.2em');
    // poem 与 image 块不再被丢弃
    expect(typ).toContain('第一句诗 \\');
    expect(typ).toContain('let w = size.width * 60%');
    expect(typ).toContain('image("images/im1.png", width: w');
    expect(typ).toContain('breakable: false');
    expect(typ).toContain('插图说明');
    // builtin:botanical 渲染四角星 SVG 且按 zIndex 排序（d-low 在 d-top 之前）
    expect(typ).toContain('M4 24C14 24 24 14 24 4');
    expect(typ).toContain('origin: center + horizon');
    expect(typ.indexOf('STA.01')).toBeLessThan(typ.indexOf('M4 24C14 24 24 14 24 4'));

    // 纯空行转场只输出 2 倍留白（避免 block above+below + 内部 v 叠成 3 倍高度）
    const blankBreakProject: BookProject = {
      ...project,
      style: { ...project.style, typography: { ...project.style.typography, sceneBreakSymbol: '', sceneBreakGapPt: 16 } },
    };
    const blankTyp = generateTypstSource(blankBreakProject, { 'ch-1': [{ id: 'sb', type: 'scene-break', raw: '' }] });
    expect(blankTyp).toContain('#let scene-break() = v(32pt)');
  });

  it('handles emoji, accented Latin, RTL scripts, and apostrophes safely in metadata, word count, and Typst output', () => {
    const style = createStandardStyle();
    const project: BookProject = {
      id: 'bk-edge',
      schemaVersion: 2,
      createdAt: 0,
      updatedAt: 0,
      isAnthology: false,
      meta: { title: "Café & Naïve — O'Connor's Notes 🌙", author: "Siobhán O'Neill" },
      chapterOrder: ['ch-edge'],
      chapters: {
        'ch-edge': {
          id: 'ch-edge',
          kind: 'chapter',
          number: '第一章',
          title: "L'été مرحبا שלום ✨",
          author: "Siobhán O'Neill",
          tags: [],
          wordCount: 0,
        },
      },
      style,
      decorLayers: [],
      snapshots: [],
    };
    const blocks = [
      { id: 'p-1', type: 'paragraph' as const, raw: "O'Connor 在 café 写下 **مرحبا** 与 *שלום* 🌙✨" },
    ];
    const typ = generateTypstSource(project, { 'ch-edge': blocks });
    expect(typ).toContain("Café & Naïve — O'Connor's Notes 🌙");
    expect(typ).toContain("Siobhán O'Neill");
    expect(typ).toContain('مرحبا');
    expect(typ).toContain('שלום');
    expect(typ).toContain('🌙✨');
  });
});
