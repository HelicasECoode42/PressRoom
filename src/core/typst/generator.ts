import { calculateGridMetrics } from '../grid/gridCalculator';
import { BUILTIN_FONTS } from '../style/presets';
import type { BookProject, ContentBlock, DecorationLayer, PageMasterClass } from '../schema/types';
import { escapeTypstText, renderInlineToTypst } from '../text/escaper';

const CJK_FALLBACK_CHAIN = [
  'Noto Serif CJK SC',
  'Source Han Serif SC',
  'Noto Serif SC',
  'Songti SC',
  'SimSun',
];

function escapeTypstString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function resolveFontTuple(fontId: string, customFontNames?: Record<string, string>): string {
  const primary =
    (customFontNames && customFontNames[fontId]) ||
    BUILTIN_FONTS.find((f) => f.id === fontId)?.typstFamily ||
    'Noto Serif CJK SC';
  const ordered = [primary, ...CJK_FALLBACK_CHAIN.filter((f) => f !== primary)];
  return `(${ordered.map((f) => `"${f}"`).join(', ')})`;
}

function hexToRgbaTypst(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const r = parseInt(full.slice(0, 2), 16) || 30;
  const g = parseInt(full.slice(2, 4), 16) || 30;
  const b = parseInt(full.slice(4, 6), 16) || 30;
  const aPct = `${Math.round(Math.max(0.02, Math.min(1, alpha)) * 100)}%`;
  return `rgb(${r}, ${g}, ${b}, ${aPct})`;
}

function mapTypstWeight(w: number): string {
  if (w >= 700) return 'bold';
  if (w >= 600) return 'semibold';
  if (w >= 500) return 'medium';
  return 'regular';
}

function buildScopeConditionTypst(masterClasses: PageMasterClass[], isFrontPage: boolean): string {
  if (masterClasses.length === 0) return 'false';
  if (isFrontPage) {
    return masterClasses.includes('front-toc') ? 'true' : 'false';
  }
  const parts: string[] = [];
  if (masterClasses.includes('chapter-opener')) parts.push('is-opener');
  if (masterClasses.includes('body-even')) parts.push('(not is-opener and calc.even(p))');
  if (masterClasses.includes('body-odd')) parts.push('(not is-opener and calc.odd(p))');
  if (masterClasses.includes('special-page')) parts.push('false');
  if (masterClasses.includes('back-matter')) parts.push('false');
  return parts.length > 0 ? `(${parts.join(' or ')})` : 'false';
}

function buildDecorPlaceTypst(
  layer: DecorationLayer,
  pageWidthMm: number,
  pageHeightMm: number,
  accentColor: string,
  decorFileMap?: Record<string, string>,
): string {
  const dx = +((layer.xPct / 100) * pageWidthMm).toFixed(2);
  const dy = +((layer.yPct / 100) * pageHeightMm).toFixed(2);
  const sizeMm = +layer.sizeMm.toFixed(2);
  const rot = layer.rotationDeg;

  let inner = '';
  const mappedPath = decorFileMap?.[layer.id];
  if (mappedPath) {
    inner = `image("${mappedPath}", width: ${sizeMm}mm)`;
  } else if (layer.assetId === 'builtin:route-badge') {
    const strokeClr = hexToRgbaTypst(accentColor, layer.opacity);
    const fsPt = Math.max(6.5, +(sizeMm * 0.42).toFixed(1));
    inner = `box(stroke: 0.6pt + ${strokeClr}, inset: (x: 4pt, y: 2pt), radius: 1.5pt, fill: rgb(250, 249, 246, 80%))[#text(size: ${fsPt}pt, fill: ${strokeClr}, tracking: 0.14em)[● STA.01]]`;
  } else {
    const strokeClr = hexToRgbaTypst(accentColor, layer.opacity);
    const rOuter = +(sizeMm * 0.42).toFixed(2);
    const rInner = +(sizeMm * 0.12).toFixed(2);
    inner = `box(width: ${sizeMm}mm, height: ${sizeMm}mm)[#place(center + horizon, circle(radius: ${rOuter}mm, stroke: 0.55pt + ${strokeClr})) #place(center + horizon, circle(radius: ${rInner}mm, stroke: 0.55pt + ${strokeClr}))]`;
  }

  const body = rot !== 0 ? `rotate(${rot}deg, reflow: false, ${inner})` : inner;
  return `place(top + left, dx: ${dx}mm, dy: ${dy}mm, ${body})`;
}

export interface GenerateTypstOptions {
  /** 送印纯内页模式（可附加 3mm 出血） */
  interiorOnly?: boolean;
  includeBleed?: boolean;
  /** 用户本地上传字体 ID -> 实际字体族名映射 */
  customFontNames?: Record<string, string>;
  /** 装饰图层 ID -> Typst 虚拟文件路径（如 /decor/layer-1.png） */
  decorFileMap?: Record<string, string>;
}

/**
 * 纯函数 Typst 源码生成器：
 * 将 BookProject + 分章 ContentBlock[] 编译为可直接用 Typst WASM 或本地 Typst CLI 出 PDF 的 .typ 源码。
 * 严格对齐印刷规范：binding: left、CJK 光学基线、Noto Serif CJK SC 回退、页眉线条、章首页自动隐眉、
 * 样式化目录、矢量转场与装饰图层。
 */
export function generateTypstSource(
  project: BookProject,
  chapterBlocksMap: Record<string, ContentBlock[]>,
  options: GenerateTypstOptions = {},
): string {
  const { style, meta } = project;
  const grid = calculateGridMetrics(style);
  const bleed = options.includeBleed ? style.paper.bleedMm : 0;
  // 骑马钉中缝不裁切，无内侧出血；胶装 / 锁线四周保留 3mm 出血
  const insideBleed = style.paper.binding === 'saddle-stitch' ? 0 : bleed;

  const bodyFontTuple = resolveFontTuple(style.roles.body.fontId, options.customFontNames);
  const titleFontTuple = resolveFontTuple(style.roles.chapterTitle.fontId, options.customFontNames);
  const chNumFontTuple = resolveFontTuple(style.roles.chapterNum.fontId, options.customFontNames);
  const secNumFontTuple = resolveFontTuple(style.roles.sectionNum.fontId, options.customFontNames);
  const secTitleFontTuple = resolveFontTuple(style.roles.sectionTitle.fontId, options.customFontNames);
  const headerFontTuple = resolveFontTuple(style.roles.header.fontId, options.customFontNames);
  const pageNumFontTuple = resolveFontTuple(style.roles.pageNum.fontId, options.customFontNames);
  const quoteFontTuple = resolveFontTuple(style.roles.quote.fontId, options.customFontNames);
  const footnoteFontTuple = resolveFontTuple(style.roles.footnote.fontId, options.customFontNames);

  const leadingPt = +(style.roles.body.fontSizePt * (style.typography.leadingRatio - 1)).toFixed(2);
  const parSpacingPt = +(leadingPt + style.typography.paragraphGapPt).toFixed(2);

  const pageWidth = +(grid.trimWidthMm + bleed + insideBleed).toFixed(2);
  const pageHeight = +(grid.trimHeightMm + bleed * 2).toFixed(2);
  const marginTop = +(style.margins.topMm + bleed).toFixed(2);
  const marginBottom = +(style.margins.bottomMm + bleed).toFixed(2);
  const marginInside = +(style.margins.insideMm + insideBleed).toFixed(2);
  const marginOutside = +(style.margins.outsideMm + bleed).toFixed(2);

  // 页眉底线表达式（每条调用自带 #，用于 Typst markup 块内）
  const headerLineExpr = (() => {
    const st = style.headerFooter.headerLineStyle;
    if (st === 'none') return '';
    if (st === 'dashed') {
      return `#v(2pt)\n        #line(length: 100%, stroke: (paint: rgb("${style.typography.accentColor}"), thickness: 0.5pt, dash: (2.5pt, 2pt)))`;
    }
    if (st === 'double') {
      return `#v(2pt)\n        #line(length: 100%, stroke: 0.45pt + rgb("${style.typography.accentColor}"))\n        #v(1.2pt)\n        #line(length: 100%, stroke: 0.45pt + rgb("${style.typography.accentColor}"))`;
    }
    return `#v(2pt)\n        #line(length: 100%, stroke: 0.4pt + luma(78%))`;
  })();

  // 页码格式表达式
  const pageNumExpr = (() => {
    const fmt = style.headerFooter.pageNumFmt;
    if (fmt === 'dash') return `[\u2014 #str(p) \u2014]`;
    if (fmt === 'pad') return `[#if p < 10 { "0" + str(p) } else { str(p) }]`;
    if (fmt === 'cn') return `[#numbering("一", p)]`;
    return `[#str(p)]`;
  })();

  // 装饰图层（正文页 background / foreground）
  const visibleLayers = project.decorLayers.filter((l) => l.visible);
  const buildLayerBlock = (zLayer: 'underlay' | 'overlay', isFront: boolean): string => {
    const subset = visibleLayers.filter((l) => l.zLayer === zLayer);
    if (subset.length === 0) return 'none';
    const items = subset.map((layer) => {
      const cond = buildScopeConditionTypst(layer.scope.masterClasses, isFront);
      const placed = buildDecorPlaceTypst(
        layer,
        pageWidth,
        pageHeight,
        style.typography.accentColor,
        options.decorFileMap,
      );
      return `if ${cond} { ${placed} }`;
    });
    return `context { let p = here().page(); let is-opener = query(<ch-opener>).any(m => m.location().page() == p); ${items.join('; ')} }`;
  };

  const bodyBg = buildLayerBlock('underlay', false);
  const bodyFg = buildLayerBlock('overlay', false);
  const frontBg = buildLayerBlock('underlay', true);
  const frontFg = buildLayerBlock('overlay', true);

  // 场景转场符表达式
  const sceneBreakBody = (() => {
    const sym = style.typography.sceneBreakSymbol;
    if (sym === '') return `v(${Math.max(4, style.typography.sceneBreakGapPt)}pt)`;
    if (sym === '○') {
      return `align(center, circle(radius: 1.15mm, stroke: 0.65pt + rgb("${style.typography.accentColor}")))`;
    }
    if (sym === '●') {
      return `align(center, circle(radius: 1.1mm, fill: rgb("${style.typography.accentColor}")))`;
    }
    if (sym === '—') {
      return `align(center, line(length: 18mm, stroke: 0.6pt + rgb("${style.typography.accentColor}")))`;
    }
    return `align(center)[#text(fill: rgb("${style.typography.accentColor}"), size: ${style.roles.sectionTitle.fontSizePt}pt, tracking: 0.18em)[${escapeTypstText(sym)}]]`;
  })();

  const lines: string[] = [
    `// Generated by PressRoom (印室)`,
    `#set document(title: "${escapeTypstString(meta.title)}", author: "${escapeTypstString(meta.author)}")`,
    `#set text(`,
    `  font: ${bodyFontTuple},`,
    `  size: ${style.roles.body.fontSizePt}pt,`,
    `  weight: "${mapTypstWeight(style.roles.body.fontWeight)}",`,
    `  fill: rgb("${style.roles.body.color}"),`,
    `  lang: "zh",`,
    `  region: "CN",`,
    `  top-edge: 0.8em,`,
    `  bottom-edge: -0.2em,`,
    `  cjk-latin-spacing: auto,`,
    `)`,
    `#set par(`,
    `  justify: ${style.roles.body.align === 'justify' ? 'true' : 'false'},`,
    `  leading: ${leadingPt}pt,`,
    `  spacing: ${parSpacingPt}pt,`,
    `  first-line-indent: (amount: ${style.typography.firstLineIndentEm}em, all: true),`,
    `)`,
    style.typography.widowOrphanGuard
      ? `#set text(costs: (widow: 1000%, orphan: 1000%, runt: 500%))`
      : '',
    `#set footnote.entry(`,
    `  separator: line(length: 32%, stroke: 0.45pt + luma(65%)),`,
    `  clearance: 8pt,`,
    `  gap: 4pt,`,
    `)`,
    `#show footnote.entry: it => text(font: ${footnoteFontTuple}, size: ${style.roles.footnote.fontSizePt}pt, fill: rgb("${style.roles.footnote.color}"))[#it]`,
    style.headerFooter.footnoteStyle === 'circled'
      ? `#set footnote(numbering: "①")`
      : `#set footnote(numbering: "[1]")`,
    ``,
    `#set page(`,
    `  width: ${pageWidth}mm,`,
    `  height: ${pageHeight}mm,`,
    `  binding: left,`,
    `  margin: (top: ${marginTop}mm, bottom: ${marginBottom}mm, inside: ${marginInside}mm, outside: ${marginOutside}mm),`,
    `  background: ${bodyBg},`,
    `  foreground: ${bodyFg},`,
    `  header-ascent: 42%,`,
    `  footer-descent: 42%,`,
    `  header: context {`,
    `    let p = here().page()`,
    `    let is-opener = query(<ch-opener>).any(m => m.location().page() == p)`,
    `    if ${style.headerFooter.showHeader ? 'true' : 'false'} and not is-opener {`,
    `      set text(font: ${headerFontTuple}, size: ${style.roles.header.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.header.fontWeight)}", fill: rgb("${style.roles.header.color}"))`,
    `      let prev-chs = query(<ch-title>.before(here()))`,
    `      let cur-ch = if prev-chs.len() > 0 { prev-chs.last().value } else { "${escapeTypstString(meta.title)}" }`,
    `      let odd-txt = ${style.headerFooter.headerOddMode === 'custom' && style.headerFooter.headerOddCustom ? `"${escapeTypstString(style.headerFooter.headerOddCustom)}"` : 'cur-ch'}`,
    `      let even-txt = "${escapeTypstString(style.headerFooter.headerEven || meta.title)}"`,
    `      let txt = if calc.odd(p) { odd-txt } else { even-txt }`,
    `      block(width: 100%, below: 0pt)[`,
    `        #align(if calc.odd(p) { right } else { left })[#txt]`,
    headerLineExpr ? `        ${headerLineExpr}` : '',
    `      ]`,
    `    }`,
    `  },`,
    `  footer: context {`,
    `    if ${style.headerFooter.showPageNum ? 'true' : 'false'} {`,
    `      set text(font: ${pageNumFontTuple}, size: ${style.roles.pageNum.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.pageNum.fontWeight)}", fill: rgb("${style.roles.pageNum.color}"))`,
    `      let p = here().page()`,
    `      let pos = "${style.headerFooter.pageNumPos}"`,
    `      let al = if pos == "center" { center } else if pos == "inside" { if calc.odd(p) { left } else { right } } else { if calc.odd(p) { right } else { left } }`,
    `      align(al)${pageNumExpr}`,
    `    }`,
    `  },`,
    `)`,
    ``,
    `#let scene-break() = block(above: ${style.typography.sceneBreakGapPt}pt, below: ${style.typography.sceneBreakGapPt}pt, sticky: false, width: 100%)[`,
    `  #${sceneBreakBody}`,
    `]`,
    ``,
  ];

  // 目录页（无页眉页脚，支持素净小说与现代路线志两套视觉风格）
  if (style.toc.enabled) {
    lines.push(
      `#page(header: none, footer: none, background: ${frontBg}, foreground: ${frontFg})[`,
      `  #set par(first-line-indent: 0em)`,
      style.toc.style === 'modern-serif'
        ? [
            `  #v(8mm)`,
            `  #text(font: ${titleFontTuple}, size: 28pt, style: "italic", fill: rgb("${style.typography.accentColor}"))[${escapeTypstText(style.toc.title)}]`,
            `  #v(3mm)`,
            `  #grid(columns: (auto, 1fr, auto, auto), gutter: 5pt, align: horizon,`,
            `    circle(radius: 1.1mm, stroke: 0.7pt + rgb("${style.typography.accentColor}")),`,
            `    line(length: 100%, stroke: (paint: rgb("${style.typography.accentColor}"), thickness: 0.55pt, dash: (2.8pt, 2.2pt))),`,
            `    text(size: 7.5pt, fill: luma(50%), tracking: 0.2em)[${escapeTypstText(style.toc.subtitle)}],`,
            `    circle(radius: 1.1mm, fill: rgb("${style.typography.accentColor}")),`,
            `  )`,
            `  #v(10mm)`,
          ].join('\n')
        : [
            `  #v(10mm)`,
            `  #align(center)[`,
            `    #text(font: ${titleFontTuple}, size: 15pt, weight: "semibold", tracking: 0.45em, fill: rgb("${style.typography.accentColor}"))[${escapeTypstText(style.toc.title)}]`,
            `    #v(2mm)`,
            `    #text(size: 7.5pt, fill: luma(58%), tracking: 0.25em)[${escapeTypstText(style.toc.subtitle)}]`,
            `  ]`,
            `  #v(12mm)`,
          ].join('\n'),
      `  #context {`,
      `    let entries = query(<ch-entry>)`,
      `    for (idx, item) in entries.enumerate() {`,
      `      let info = item.value`,
      `      let pg = item.location().page()`,
      `      let pg-str = if pg < 10 { "0" + str(pg) } else { str(pg) }`,
      `      link(item.location(), block(width: 100%, above: 0pt, below: 8pt, grid(`,
      `        columns: (auto, auto, 1fr, auto),`,
      `        column-gutter: 6pt,`,
      `        align: (left + horizon, left + horizon, horizon, right + horizon),`,
      `        text(font: ${chNumFontTuple}, size: 9pt, fill: rgb("${style.typography.accentColor}"))[#info.num],`,
      `        text(font: ${bodyFontTuple}, size: 10pt, fill: rgb("${style.roles.body.color}"))[#info.title #if info.author != "" { text(size: 8pt, fill: luma(52%))[ · #info.author] }],`,
      `        line(length: 100%, stroke: (paint: luma(76%), thickness: 0.5pt, dash: (0.6pt, 3.2pt))),`,
      `        text(size: 9pt, fill: luma(45%))[#pg-str],`,
      `      )))`,
      `    }`,
      `  }`,
      `]`,
    );
    if (style.toc.versoBlank) {
      lines.push(`#page(header: none, footer: none, background: none, foreground: none)[]`);
    }
  }

  // 正文章节
  for (let idx = 0; idx < project.chapterOrder.length; idx++) {
    const chId = project.chapterOrder[idx];
    const ch = project.chapters[chId];
    if (!ch) continue;
    const blocks = chapterBlocksMap[chId] ?? [];

    if (idx > 0) lines.push(`#pagebreak(weak: true)`);

    const chNumEsc = escapeTypstText(ch.number || '');
    const chTitleEsc = escapeTypstText(ch.title);
    const chAuthorEsc = project.isAnthology && ch.author ? escapeTypstText(ch.author) : '';
    const chNumStr = escapeTypstString(ch.number || '');
    const chTitleStr = escapeTypstString(ch.title);
    const chAuthorStr = project.isAnthology && ch.author ? escapeTypstString(ch.author) : '';
    const chAlign = style.roles.chapterTitle.align === 'justify' ? 'left' : style.roles.chapterTitle.align;

    lines.push(
      `#metadata((num: "${chNumStr}", title: "${chTitleStr}", author: "${chAuthorStr}")) <ch-entry>`,
      `#metadata("${chTitleStr}") <ch-title>`,
      `#metadata(true) <ch-opener>`,
      `#block(above: 6mm, below: 7mm, width: 100%, sticky: true)[`,
      `  #set par(first-line-indent: 0em)`,
      `  #align(${chAlign})[`,
      ch.number
        ? `    #text(font: ${chNumFontTuple}, size: ${style.roles.chapterNum.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.chapterNum.fontWeight)}", fill: rgb("${style.roles.chapterNum.color}"), tracking: 0.22em)[${chNumEsc}]\n    #v(2.5pt)`
        : '',
      `    #text(font: ${titleFontTuple}, size: ${style.roles.chapterTitle.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.chapterTitle.fontWeight)}", fill: rgb("${style.roles.chapterTitle.color}"), tracking: 0.1em)[${chTitleEsc}]`,
      project.isAnthology && ch.author
        ? `    #v(4pt)\n    #text(size: ${style.roles.chapterAuthor.fontSizePt}pt, fill: rgb("${style.roles.chapterAuthor.color}"))[文 / ${chAuthorEsc}]`
        : '',
      style.templateId === 'route-modern'
        ? `    #v(4pt)\n    #line(length: 22mm, stroke: (paint: rgb("${style.typography.accentColor}"), thickness: 0.65pt, dash: (2.6pt, 2pt)))`
        : '',
      `  ]`,
      `]`,
    );

    for (const blk of blocks) {
      if (blk.type === 'scene-break') {
        lines.push(`#scene-break()`);
      } else if (blk.type === 'section') {
        const numPart = blk.number
          ? `#text(font: ${secNumFontTuple}, size: ${style.roles.sectionNum.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.sectionNum.fontWeight)}", fill: rgb("${style.roles.sectionNum.color}"))[${escapeTypstText(blk.number)}]#h(2.5mm)`
          : '';
        const titlePart = `#text(font: ${secTitleFontTuple}, size: ${style.roles.sectionTitle.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.sectionTitle.fontWeight)}", fill: rgb("${style.roles.sectionTitle.color}"))[${escapeTypstText(blk.title ?? blk.raw)}]`;
        lines.push(
          `#block(above: 18pt, below: 10pt, sticky: true, width: 100%)[\n  #set par(first-line-indent: 0em)\n  ${numPart}${titlePart}\n]`,
        );
      } else if (blk.type === 'letter') {
        lines.push(
          `#pad(left: 2em, right: 1em, top: 8pt, bottom: 8pt)[`,
          `  #set par(first-line-indent: 0em)`,
          `  #text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, fill: rgb("${style.roles.quote.color}"))[${renderInlineToTypst(blk.raw)}]`,
          blk.signature ? `  #align(right)[${escapeTypstText(blk.signature)}]` : '',
          `]`,
        );
      } else if (blk.type === 'paragraph') {
        lines.push(
          renderInlineToTypst(blk.raw, { strongColor: style.roles.bodyStrong.color }),
          '',
        );
      }
    }
  }

  return lines.filter((l) => l !== undefined).join('\n');
}
