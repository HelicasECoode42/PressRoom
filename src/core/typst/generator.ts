import { illustrationBox } from '../grid/illustration';
import { calculateGridMetrics } from '../grid/gridCalculator';
import { computeFoldSideLayout } from '../grid/foldLayout';
import { colophonUsesTocVerso as isColophonTocVerso, getVisibleColophonRows } from '../print/colophon';
import { chapterAuthor } from '../text/chapterAuthor';
import { BUILTIN_FONTS } from '../style/presets';
import type { BookProject, ContentBlock, DecorationLayer, PageScopeRule } from '../schema/types';
import { escapeTypstText, renderInlineToTypst } from '../text/escaper';
import { sanitizeDecorLayers, sanitizeStyle } from '../schema/sanitize';

const CJK_FALLBACK_CHAIN = [
  'Noto Serif SC',
  'Noto Serif CJK SC',
  'Source Han Serif SC',
  'Noto Serif JP',
  'Noto Serif CJK JP',
  'Songti SC',
  'SimSun',
];

const BUILTIN_FONT_ALIASES: Record<string, string[]> = {
  'source-han-serif-sc': ['Source Han Serif SC', 'Noto Serif SC', 'Noto Serif CJK SC', 'Noto Serif JP', 'Noto Serif CJK JP'],
  'source-han-sans-sc': ['Source Han Sans SC', 'Noto Sans CJK SC', 'Noto Sans SC'],
  'lxgw-wenkai': ['LXGW WenKai', 'LXGW WenKai Screen'],
  'zhuque-fangsong': ['Zhuque Fangsong', 'STFangsong', 'FangSong'],
  'cormorant-garamond': ['Cormorant Garamond', 'EB Garamond'],
};

function escapeTypstString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function resolveFontTuple(fontId: string, customFontNames?: Record<string, string>): string {
  const custom = customFontNames?.[fontId];
  const aliases = BUILTIN_FONT_ALIASES[fontId];
  const builtinPrimary = BUILTIN_FONTS.find((f) => f.id === fontId)?.typstFamily;
  const candidates = [
    ...(custom ? [custom] : []),
    ...(aliases ?? (builtinPrimary ? [builtinPrimary] : [])),
    ...CJK_FALLBACK_CHAIN,
  ];
  const seen = new Set<string>();
  const ordered = candidates.filter((f) => {
    if (seen.has(f)) return false;
    seen.add(f);
    return true;
  });
  return `(${ordered.map((f) => `"${escapeTypstString(f)}"`).join(', ')})`;
}

function mapTypstAlign(align: string): 'left' | 'center' | 'right' {
  if (align === 'center' || align === 'right') return align;
  return 'left';
}

function formatTrackingArg(trackingEm: number | undefined, defaultEm?: number): string {
  const val = trackingEm !== undefined ? trackingEm : defaultEm;
  return val !== undefined && val !== 0 ? `, tracking: ${+val.toFixed(3)}em` : '';
}

function wrapOffset(expr: string, offsetMm?: { dx: number; dy: number }): string {
  if (!offsetMm || (offsetMm.dx === 0 && offsetMm.dy === 0)) return expr;
  return `move(dx: ${+offsetMm.dx.toFixed(2)}mm, dy: ${+offsetMm.dy.toFixed(2)}mm, ${expr})`;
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

function buildScopeConditionTypst(scope: PageScopeRule, isFrontPage: boolean): string {
  const { masterClasses } = scope;
  const parts: string[] = [];
  if (isFrontPage) {
    if (masterClasses.includes('front-toc')) parts.push('true');
  } else {
    if (masterClasses.includes('chapter-opener')) parts.push('(is-opener and not is-special and not is-back)');
    if (masterClasses.includes('body-even')) parts.push('(not is-opener and not is-back and calc.even(p))');
    if (masterClasses.includes('body-odd')) parts.push('(not is-opener and not is-back and calc.odd(p))');
    if (masterClasses.includes('special-page')) parts.push('is-special');
    if (masterClasses.includes('back-matter')) parts.push('is-back');
  }
  const tuple = (values: string[]) => `(${values.map((value) => `"${escapeTypstString(value)}"`).join(', ')},)`;
  let match = parts.length ? `(${parts.join(' or ')})` : 'false';
  if (!isFrontPage && scope.chapterIds?.length) {
    match += ` and (chapter == none or ${tuple(scope.chapterIds)}.contains(chapter.value.id))`;
  }
  if (scope.customTags?.length) {
    match = isFrontPage ? 'false' :
      `(${match}) and chapter != none and ${tuple(scope.customTags)}.any(tag => chapter.value.tags.contains(tag))`;
  }
  if (scope.includePages?.length) match = `((${scope.includePages.join(', ')},).contains(p) or (${match}))`;
  if (scope.excludePages?.length) match = `not (${scope.excludePages.join(', ')},).contains(p) and (${match})`;
  return match;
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
  // 装饰图路径会被写进 image("...")，只接受我们自己生成的相对路径，避免未转义字符串闭合引号
  const safeMappedPath = mappedPath && /^decor\/[A-Za-z0-9._-]+$/.test(mappedPath) ? mappedPath : null;
  if (safeMappedPath) {
    inner = `image("${safeMappedPath}", width: ${sizeMm}mm)`;
  } else if (layer.assetId === 'builtin:route-badge') {
    const strokeClr = hexToRgbaTypst(accentColor, layer.opacity);
    const badgeW = Math.max(15, +(sizeMm * 1.4).toFixed(1));
    const fsPt = Math.max(6.5, +(sizeMm * 0.42).toFixed(1));
    inner = `box(width: ${badgeW}mm, stroke: 0.6pt + ${strokeClr}, inset: (x: 4pt, y: 2pt), radius: 1.5pt, fill: rgb(250, 249, 246, 85%))[#text(size: ${fsPt}pt, fill: ${strokeClr}, tracking: 0.18em)[● STA.01]]`;
  } else {
    // 与预览画布完全一致的四角星 + 中心圆矢量装饰
    const alpha = +Math.max(0.02, Math.min(1, layer.opacity)).toFixed(2);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48' fill='none' opacity='${alpha}'><path d='M4 24C14 24 24 14 24 4C24 14 34 24 44 24C34 24 24 34 24 44C24 34 14 24 4 24Z' stroke='${accentColor}' stroke-width='1'/><circle cx='24' cy='24' r='3.5' stroke='${accentColor}' stroke-width='1'/></svg>`;
    inner = `image(bytes("${escapeTypstString(svg)}"), format: "svg", width: ${sizeMm}mm, height: ${sizeMm}mm)`;
  }

  const body = rot !== 0 ? `rotate(${rot}deg, origin: center + horizon, reflow: false, ${inner})` : inner;
  return `place(top + left, dx: ${dx}mm, dy: ${dy}mm, ${body})`;
}

export interface GenerateTypstOptions {
  /** 送印纯内页模式（可附加 3mm 出血） */
  interiorOnly?: boolean;
  includeBleed?: boolean;
  /** 用户本地上传字体 ID -> 实际字体族名映射 */
  customFontNames?: Record<string, string>;
  /** 装饰图层 ID -> Typst 虚拟文件路径（如 decor/layer-1.png） */
  decorFileMap?: Record<string, string>;
  /** 正文插图块 ID -> Typst 虚拟文件路径（如 images/blk-1.png） */
  blockImageMap?: Record<string, string>;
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
  // 样式来自模板/旧库，进 Typst 之前统一归一：颜色只允许 #hex，数值有上下界，枚举不会拼出奇怪代码
  const style = sanitizeStyle(project.style);
  const meta = project.meta;
  const decorLayers = sanitizeDecorLayers(project.decorLayers);
  const grid = calculateGridMetrics(style);
  const bleed = options.includeBleed ? style.paper.bleedMm : 0;
  // 骑马钉中缝不裁切，无内侧出血；N 折页按展开整张大纸输出 + 四周出血；胶装 / 锁线四周保留 3mm 出血
  const insideBleed = style.paper.binding === 'saddle-stitch' ? 0 : bleed;

  const bodyFontTuple = resolveFontTuple(style.roles.body.fontId, options.customFontNames);
  const titleFontTuple = resolveFontTuple(style.roles.chapterTitle.fontId, options.customFontNames);
  const authorFontTuple = resolveFontTuple(style.roles.chapterAuthor.fontId, options.customFontNames);
  const strongFontTuple = resolveFontTuple(style.roles.bodyStrong.fontId, options.customFontNames);
  const chNumFontTuple = resolveFontTuple(style.roles.chapterNum.fontId, options.customFontNames);
  const secNumFontTuple = resolveFontTuple(style.roles.sectionNum.fontId, options.customFontNames);
  const secTitleFontTuple = resolveFontTuple(style.roles.sectionTitle.fontId, options.customFontNames);
  const headerFontTuple = resolveFontTuple(style.roles.header.fontId, options.customFontNames);
  const pageNumFontTuple = resolveFontTuple(style.roles.pageNum.fontId, options.customFontNames);
  const quoteFontTuple = resolveFontTuple(style.roles.quote.fontId, options.customFontNames);
  const footnoteFontTuple = resolveFontTuple(style.roles.footnote.fontId, options.customFontNames);

  const leadingPt = +(style.roles.body.fontSizePt * (style.typography.leadingRatio - 1)).toFixed(2);
  const parSpacingPt = +(leadingPt + style.typography.paragraphGapPt).toFixed(2);

  const pageWidth = grid.isFold
    ? +((style.paper.foldSheetMm?.width ?? 297) + bleed * 2).toFixed(2)
    : +(grid.trimWidthMm + bleed + insideBleed).toFixed(2);
  const pageHeight = +(grid.trimHeightMm + bleed * 2).toFixed(2);
  const marginTop = +(style.margins.topMm + bleed).toFixed(2);
  const marginBottom = +(style.margins.bottomMm + bleed).toFixed(2);
  const marginInside = +(style.margins.insideMm + (grid.isFold ? bleed : insideBleed)).toFixed(2);
  const marginOutside = +(style.margins.outsideMm + bleed).toFixed(2);
  const typstColumns = grid.isFold ? grid.foldPanels : grid.columns;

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

  // 装饰图层（正文页 background / foreground），按 zIndex 升序排列确保层级与预览一致
  const visibleLayers = decorLayers.filter((l) => l.visible).sort((a, b) => a.zIndex - b.zIndex);
  const buildLayerBlock = (zLayer: 'underlay' | 'overlay', isFront: boolean): string => {
    const subset = visibleLayers.filter((l) => l.zLayer === zLayer);
    if (subset.length === 0) return 'none';
    const items = subset.map((layer) => {
      const cond = buildScopeConditionTypst(layer.scope, isFront);
      const placed = buildDecorPlaceTypst(
        layer,
        pageWidth,
        pageHeight,
        style.typography.accentColor,
        options.decorFileMap,
      );
      return `if ${cond} { ${placed} }`;
    });
    return isFront ? `context { let p = here().page(); ${items.join('; ')} }` : `context {
      let p = here().page()
      let starts = query(<ch-opener>).filter(m => m.location().page() <= p)
      let chapter = if starts.len() == 0 { none } else { starts.last() }
      let is-opener = chapter != none and chapter.location().page() == p
      let is-back = chapter != none and chapter.value.kind == "afterword"
      let is-special = is-opener and chapter.value.kind == "interlude"
      ${items.join('; ')}
    }`;
  };

  // 折页模式在出血区内侧绘制折痕裁切刻度线（不落入成品文字区），包心三折页正反面自动镜像 97/100/100 <-> 100/100/97mm
  const foldCreaseMarks = (() => {
    if (!grid.isFold || bleed <= 0) return '';
    const frontCreases = computeFoldSideLayout(style, 0).creaseOffsetsMm;
    const backCreases = computeFoldSideLayout(style, 1).creaseOffsetsMm;
    const drawTicks = (offsets: number[]) =>
      offsets
        .map((x) => {
          const xMm = +(x + bleed).toFixed(2);
          return `place(top + left, dx: ${xMm}mm, dy: 0mm, line(start: (0mm, 0mm), end: (0mm, ${(bleed * 0.75).toFixed(2)}mm), stroke: 0.35pt + luma(55%))); place(bottom + left, dx: ${xMm}mm, dy: 0mm, line(start: (0mm, 0mm), end: (0mm, -${(bleed * 0.75).toFixed(2)}mm), stroke: 0.35pt + luma(55%)))`;
        })
        .join('; ');
    return `if calc.odd(p) { ${drawTicks(frontCreases)} } else { ${drawTicks(backCreases)} }`;
  })();

  const bodyBg = buildLayerBlock('underlay', false);
  const bodyFgRaw = buildLayerBlock('overlay', false);
  const bodyFg = foldCreaseMarks
    ? bodyFgRaw === 'none'
      ? `context { let p = here().page(); ${foldCreaseMarks} }`
      : bodyFgRaw.replace(/\}\s*$/, `; ${foldCreaseMarks}\n    }`)
    : bodyFgRaw;
  const frontBg = buildLayerBlock('underlay', true);
  const frontFg = buildLayerBlock('overlay', true);

  // 场景转场符表达式（纯空行时不额外再塞 v()，避免与外层 above+below 叠成 3 倍高度）
  const sceneBreakBody = (() => {
    const sym = style.typography.sceneBreakSymbol;
    if (sym === '') return '';
    if (sym === '○') {
      return `align(center, circle(radius: 1.15mm, stroke: 0.65pt + rgb("${style.typography.accentColor}")))`;
    }
    if (sym === '●') {
      return `align(center, circle(radius: 1.1mm, fill: rgb("${style.typography.accentColor}")))`;
    }
    if (sym === '—') {
      return `align(center, line(length: 18mm, stroke: 0.6pt + rgb("${style.typography.accentColor}")))`;
    }
    return `align(center)[#text(font: ${secTitleFontTuple}, fill: rgb("${style.typography.accentColor}"), size: ${style.roles.sectionTitle.fontSizePt}pt, tracking: 0.18em)[${escapeTypstText(sym)}]]`;
  })();

  const lines: string[] = [
    `// Generated by PressRoom (印室)`,
    `#set document(title: "${escapeTypstString(meta.title)}", author: "${escapeTypstString(meta.author)}")`,
    `#set text(`,
    `  font: ${bodyFontTuple},`,
    `  size: ${style.roles.body.fontSizePt}pt,`,
    `  weight: "${mapTypstWeight(style.roles.body.fontWeight)}",`,
    `  fill: rgb("${style.roles.body.color}"),`,
    ...(style.roles.body.trackingEm ? [`  tracking: ${+style.roles.body.trackingEm.toFixed(3)}em,`] : []),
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
    `#show footnote.entry: it => align(${mapTypstAlign(style.roles.footnote.align)})[#text(font: ${footnoteFontTuple}, size: ${style.roles.footnote.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.footnote.fontWeight)}", fill: rgb("${style.roles.footnote.color}")${formatTrackingArg(style.roles.footnote.trackingEm)})[#it]]`,
    style.headerFooter.footnoteStyle === 'circled'
      ? `#set footnote(numbering: "①")`
      : `#set footnote(numbering: "[1]")`,
    ``,
    `#set page(`,
    `  width: ${pageWidth}mm,`,
    `  height: ${pageHeight}mm,`,
    `  binding: left,`,
    typstColumns > 1 ? `  columns: ${typstColumns},` : '',
    `  margin: (top: ${marginTop}mm, bottom: ${marginBottom}mm, ${grid.isFold || !style.margins.mirrorOddEven ? 'left' : 'inside'}: ${marginInside}mm, ${grid.isFold || !style.margins.mirrorOddEven ? 'right' : 'outside'}: ${marginOutside}mm),`,
    `  background: ${bodyBg},`,
    `  foreground: ${bodyFg},`,
    `  header-ascent: 42%,`,
    `  footer-descent: 42%,`,
    `  header: context {`,
    `    let p = here().page()`,
    `    let is-opener = query(<ch-opener>).any(m => m.location().page() == p)`,
    `    if ${style.headerFooter.showHeader ? 'true' : 'false'} and not is-opener {`,
    `      set text(font: ${headerFontTuple}, size: ${style.roles.header.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.header.fontWeight)}", fill: rgb("${style.roles.header.color}")${formatTrackingArg(style.roles.header.trackingEm)})`,
    `      let prev-chs = query(selector(<ch-title>).before(here()))`,
    `      let cur-ch = if prev-chs.len() > 0 { prev-chs.last().value } else { "${escapeTypstString(meta.title)}" }`,
    `      let prev-hide = query(selector(<ch-hide-hdr>).before(here()))`,
    `      let hide-hdr = if prev-hide.len() > 0 { prev-hide.last().value } else { false }`,
    `      let odd-txt = ${
      style.headerFooter.headerOddMode === 'none'
        ? '""'
        : style.headerFooter.headerOddMode === 'custom'
          ? `"${escapeTypstString(style.headerFooter.headerOddCustom)}"`
          : 'cur-ch'
    }`,
    `      let even-txt = "${escapeTypstString(style.headerFooter.headerEven)}"`,
    `      let txt = if hide-hdr { "" } else if calc.odd(p) { odd-txt } else { even-txt }`,
    `      if txt.trim() != "" {`,
    `        block(width: 100%, below: 0pt)[`,
    `          #align(if calc.odd(p) { right } else { left })[#txt]`,
    headerLineExpr ? `          ${headerLineExpr}` : '',
    `        ]`,
    `      }`,
    `    }`,
    `  },`,
    `  footer: context {`,
    `    if ${style.headerFooter.showPageNum ? 'true' : 'false'} {`,
    `      set text(font: ${pageNumFontTuple}, size: ${style.roles.pageNum.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.pageNum.fontWeight)}", fill: rgb("${style.roles.pageNum.color}")${formatTrackingArg(style.roles.pageNum.trackingEm)})`,
    `      let p = here().page()`,
    `      let pos = "${style.headerFooter.pageNumPos}"`,
    `      let al = if pos == "center" { center } else if pos == "inside" { if calc.odd(p) { left } else { right } } else { if calc.odd(p) { right } else { left } }`,
    `      align(al)${pageNumExpr}`,
    `    }`,
    `  },`,
    `)`,
    ``,
    typstColumns > 1 ? `#set columns(gutter: ${grid.isFold ? style.margins.insideMm + style.margins.outsideMm : 6}mm)` : '',
    sceneBreakBody
      ? `#let scene-break() = block(above: ${style.typography.sceneBreakGapPt}pt, below: ${style.typography.sceneBreakGapPt}pt, sticky: false, width: 100%)[\n  #${sceneBreakBody}\n]`
      : `#let scene-break() = v(${+(style.typography.sceneBreakGapPt * 2).toFixed(1)}pt)`,
    ``,
  ];

  // 折页模式若开启「第 1 折留作封面」，只空出第 1 栏（整张纸的 1/N），正文紧接着从第 2 折起排
  if (grid.isFold && style.paper.foldReserveCoverSide) {
    lines.push(`#colbreak()`);
  }

  const buildColophonPageTypst = (): string[] => {
    const colophon = project.colophon;
    if (!colophon?.enabled || grid.isFold) return [];
    const rows = getVisibleColophonRows(colophon);
    const isMinimal = colophon.layout === 'minimal';
    const isSidebar = colophon.layout === 'sidebar';
    const vAlign = colophon.verticalAlign ?? 'center';
    const rowPt = colophon.fontSizePt ?? Math.max(8, style.roles.quote.fontSizePt);
    const titlePt = Math.max(10.5, +(rowPt * 1.35).toFixed(1));
    const subPt = Math.max(6.8, +(rowPt * 0.78).toFixed(1));
    const noticePt = Math.max(6.8, +(rowPt * 0.84).toFixed(1));
    const accent = style.typography.accentColor;

    const gridRows = rows.map((row) => {
      const lbl = escapeTypstText(isSidebar ? row.label : `${row.label}：`);
      const val = escapeTypstText(row.value);
      return `      text(fill: rgb("${style.roles.quote.color}").lighten(15%))[${lbl}], [${val}],`;
    });

    const inner: string[] = [
      `  #set par(first-line-indent: 0em, justify: false)`,
      vAlign === 'top' ? `  #v(8mm)` : `  #v(1fr)`,
      isMinimal ? `  #align(center)[#block(width: 82%)[` : `  #block(width: 100%)[`,
    ];

    if (colophon.subtitle) {
      inner.push(
        `    #align(${isMinimal ? 'center' : 'left'})[#text(font: ${headerFontTuple}, size: ${subPt}pt, tracking: 0.26em, fill: rgb("${accent}"))[${escapeTypstText(colophon.subtitle.toUpperCase())}]]`,
      );
    }
    if (colophon.heading) {
      inner.push(
        `    #align(${isMinimal ? 'center' : 'left'})[#text(font: ${titleFontTuple}, size: ${titlePt}pt, weight: "semibold", tracking: 0.12em, fill: rgb("${style.roles.chapterTitle.color}"))[${escapeTypstText(colophon.heading)}]]`,
      );
    }
    if (colophon.heading || colophon.subtitle) {
      inner.push(`    #v(${isMinimal ? '5mm' : '4mm'})`);
    }

    if (gridRows.length > 0) {
      const gridExpr = [
        `    #set text(font: ${quoteFontTuple}, size: ${rowPt}pt, fill: rgb("${style.roles.quote.color}"))`,
        `    #grid(columns: (auto, 1fr), column-gutter: 4.5mm, row-gutter: 2.2mm, align: (left + top, left + top),`,
        ...gridRows,
        `    )`,
      ];
      if (isSidebar) {
        inner.push(
          `    #block(width: 100%, inset: (left: 3.5mm, y: 1mm), stroke: (left: 1.4pt + rgb("${accent}")))[`,
          ...gridExpr.map((l) => `  ${l}`),
          `    ]`,
        );
      } else {
        inner.push(...gridExpr);
      }
    }

    if (colophon.notice) {
      const noticeEsc = escapeTypstText(colophon.notice).replace(/\r?\n/g, ' \\\n      ');
      inner.push(`    #v(6mm)`);
      if (colophon.layout === 'ruled') {
        inner.push(`    #line(length: 100%, stroke: 0.55pt + rgb("${accent}").lighten(30%))`, `    #v(3.5mm)`);
      }
      inner.push(
        `    #align(${isMinimal ? 'center' : 'left'})[#text(font: ${quoteFontTuple}, size: ${noticePt}pt, fill: rgb("${style.roles.quote.color}").lighten(18%))[${noticeEsc}]]`,
      );
    }

    inner.push(isMinimal ? `  ]]` : `  ]`, vAlign === 'bottom' ? `  #v(6mm)` : `  #v(1fr)`);

    return [
      `#page(columns: 1, header: none, footer: none, background: ${frontBg}, foreground: ${frontFg})[`,
      ...inner,
      `]`,
    ];
  };

  const colophonUsesTocVerso = isColophonTocVerso(style.toc, project.colophon, grid.isFold);

  // 可选前置扉页 / 书名标题页（排在目录之前，N 折页模式下跳过）
  if (style.toc.titlePageEnabled && !grid.isFold) {
    const tpTitle = (style.toc.titlePageTitle?.trim() || project.meta.title || '未命名作品').trim();
    const tpSubtitle = (style.toc.titlePageSubtitle?.trim() || '').trim();
    const tpAuthor = (!project.meta.hidePersonalByline && project.meta.author?.trim()) ? project.meta.author.trim() : '';
    lines.push(
      `#page(columns: 1, header: none, footer: none, background: ${frontBg}, foreground: ${frontFg})[`,
      `  #set par(first-line-indent: 0em)`,
      `  #v(1.2fr)`,
      `  #align(center)[`,
      `    #text(font: ${titleFontTuple}, size: ${Math.max(16, Math.round(style.roles.chapterTitle.fontSizePt * 1.45))}pt, weight: "${mapTypstWeight(style.roles.chapterTitle.fontWeight)}", tracking: 0.14em, fill: rgb("${style.roles.chapterTitle.color}"))[${escapeTypstText(tpTitle)}]`,
      ...(tpSubtitle
        ? [
            `    #v(4mm)`,
            `    #line(length: 14mm, stroke: 0.55pt + rgb("${style.typography.accentColor}").lighten(20%))`,
            `    #v(4mm)`,
            `    #text(font: ${quoteFontTuple}, size: ${Math.max(8.5, style.roles.quote.fontSizePt)}pt, tracking: 0.08em, fill: luma(42%))[${escapeTypstText(tpSubtitle)}]`,
          ]
        : []),
      ...(tpAuthor
        ? [
            `    #v(10mm)`,
            `    #text(font: ${authorFontTuple}, size: ${Math.max(8.5, style.roles.chapterAuthor.fontSizePt)}pt, tracking: 0.18em, fill: luma(35%))[${escapeTypstText(tpAuthor)}]`,
          ]
        : []),
      `  ]`,
      `  #v(1.8fr)`,
      `]`,
    );
    if (style.toc.titlePageVersoBlank !== false) {
      lines.push(`#page(header: none, footer: none, background: none, foreground: none)[]`);
    }
  }

  // 目录页（N 折页模式下跳过独立书册目录页）
  if (style.toc.enabled && !grid.isFold) {
    lines.push(
      `#page(columns: 1, header: none, footer: none, background: ${frontBg}, foreground: ${frontFg})[`,
      `  #set par(first-line-indent: 0em)`,
      style.toc.style === 'modern-serif'
        ? [
            `  #v(8mm)`,
            `  #text(font: ${titleFontTuple}, size: 28pt, weight: "${mapTypstWeight(style.roles.chapterTitle.fontWeight)}", style: "italic", fill: rgb("${style.typography.accentColor}"))[${escapeTypstText(style.toc.title)}]`,
            `  #v(3mm)`,
            `  #grid(columns: (auto, 1fr, auto, auto), gutter: 5pt, align: horizon,`,
            `    circle(radius: 1.1mm, stroke: 0.7pt + rgb("${style.typography.accentColor}")),`,
            `    line(length: 100%, stroke: (paint: rgb("${style.typography.accentColor}"), thickness: 0.55pt, dash: (2.8pt, 2.2pt))),`,
            `    text(font: ${headerFontTuple}, size: 7.5pt, fill: luma(50%), tracking: 0.2em)[${escapeTypstText(style.toc.subtitle)}],`,
            `    circle(radius: 1.1mm, fill: rgb("${style.typography.accentColor}")),`,
            `  )`,
            `  #v(10mm)`,
          ].join('\n')
        : [
            `  #v(10mm)`,
            `  #align(center)[`,
            `    #text(font: ${titleFontTuple}, size: 15pt, weight: "${mapTypstWeight(style.roles.chapterTitle.fontWeight)}", tracking: 0.45em, fill: rgb("${style.typography.accentColor}"))[${escapeTypstText(style.toc.title)}]`,
            `    #v(2mm)`,
            `    #text(font: ${headerFontTuple}, size: 7.5pt, fill: luma(58%), tracking: 0.25em)[${escapeTypstText(style.toc.subtitle)}]`,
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
      `        text(font: ${chNumFontTuple}, size: 9pt, weight: "${mapTypstWeight(style.roles.chapterNum.fontWeight)}", fill: rgb("${style.typography.accentColor}"))[#info.num],`,
      `        text(font: ${bodyFontTuple}, size: 10pt, weight: "${mapTypstWeight(style.roles.body.fontWeight)}", fill: rgb("${style.roles.body.color}"))[#info.title #if info.author != "" { text(font: ${authorFontTuple}, size: 8pt, fill: luma(52%))[ · #info.author] }],`,
      `        line(length: 100%, stroke: (paint: luma(76%), thickness: 0.5pt, dash: (0.6pt, 3.2pt))),`,
      `        text(font: ${pageNumFontTuple}, size: 9pt, weight: "${mapTypstWeight(style.roles.pageNum.fontWeight)}", fill: luma(45%))[#pg-str],`,
      `      )))`,
      `    }`,
      `  }`,
      `]`,
    );
    if (style.toc.versoBlank) {
      if (colophonUsesTocVerso) {
        lines.push(...buildColophonPageTypst());
      } else {
        lines.push(`#page(header: none, footer: none, background: none, foreground: none)[]`);
      }
    }
  }

  // 刊本信息 / Staff 页：未启用目录背面时，置于第一章之前
  if (!grid.isFold && project.colophon?.enabled && project.colophon.placement === 'toc-verso' && !colophonUsesTocVerso) {
    lines.push(...buildColophonPageTypst());
  }

  // 正文章节（不发全局 #set align，避免正文对齐污染章标题/小节/引文等独立角色）
  const bodyAlign = mapTypstAlign(style.roles.body.align);
  const chNumAlign = mapTypstAlign(style.roles.chapterNum.align);
  const chTitleAlign = mapTypstAlign(style.roles.chapterTitle.align);
  const chAuthorAlign = mapTypstAlign(style.roles.chapterAuthor.align);
  const sectionAlign = mapTypstAlign(style.roles.sectionTitle.align);
  const quoteAlign = mapTypstAlign(style.roles.quote.align);

  for (let idx = 0; idx < project.chapterOrder.length; idx++) {
    const chId = project.chapterOrder[idx];
    const ch = project.chapters[chId];
    if (!ch) continue;
    const blocks = chapterBlocksMap[chId] ?? [];

    if (idx > 0) lines.push(grid.isFold ? '#colbreak(weak: true)' : '#pagebreak(weak: true)');

    const effectiveChNum = project.meta.hideChapterNumber ? '' : (ch.number || '');
    const chNumEsc = escapeTypstText(effectiveChNum);
    const chTitleEsc = escapeTypstText(ch.title).replace(/\r?\n/g, ' \\\n  ');
    const singleLineTitle = ch.title.replace(/\s*\r?\n+\s*/g, ' ').trim();
    const chSubtitleEsc = ch.subtitle ? escapeTypstText(ch.subtitle) : '';
    const author = chapterAuthor(project, ch);
    const chAuthorEsc = escapeTypstText(author);
    const chNumStr = escapeTypstString(effectiveChNum);
    const chTitleStr = escapeTypstString(singleLineTitle);
    const chAuthorStr = project.isAnthology ? escapeTypstString(author) : '';
    const hideTitle = ch.hideTitle === true;

    const openerDecor = (() => {
      if (style.templateId === 'route-modern') {
        return `  #v(4pt)\n  #box(width: 68%)[#grid(columns: (auto, 1fr, auto), gutter: 4pt, align: horizon, circle(radius: 1mm, stroke: 0.65pt + rgb("${style.typography.accentColor}")), line(length: 100%, stroke: (paint: rgb("${style.typography.accentColor}"), thickness: 0.65pt, dash: (2.6pt, 2pt))), circle(radius: 1mm, fill: rgb("${style.typography.accentColor}")))]`;
      }
      if (style.templateId === 'dual-column') {
        return `  #v(4pt)\n  #align(center)[#stack(dir: ttb, spacing: 1.5pt, line(length: 24mm, stroke: 0.8pt + rgb("${style.typography.accentColor}")), line(length: 24mm, stroke: 0.45pt + rgb("${style.typography.accentColor}")))]`;
      }
      return '';
    })();

    const renderLetterBlock = (blk: ContentBlock): string[] => {
      const letterBody = renderInlineToTypst(blk.raw, { showFootnote: style.headerFooter.showFootnote, footnoteStyle: style.headerFooter.footnoteStyle, footnotes: blk.footnotes }).replace(/\r?\n/g, ' \\\n  ');
      if (blk.title === 'AO3-META') {
        const metaSizePt = Math.max(7, +(style.roles.quote.fontSizePt * 0.86).toFixed(1));
        const rows = blk.raw
          .split(/\r?\n/)
          .map((line) => line.replace(/\s+([,;:.!?])/g, '$1').trim())
          .filter(Boolean)
          .map((line) => {
            const colonIdx = line.indexOf(':');
            if (colonIdx > 0) {
              const rawKey = line.slice(0, colonIdx + 1).trim();
              const k = escapeTypstText(rawKey);
              const v = escapeTypstText(line.slice(colonIdx + 1).trim());
              const isWarning = /^archive warning:/i.test(rawKey);
              const isLinkTag = !/^(language|stats):/i.test(rawKey);
              const kCell = isWarning ? `text(weight: "bold")[${k}]` : `[${k}]`;
              const vInner = isWarning ? `text(weight: "bold")[${v}]` : `[${v}]`;
              const vCell = isLinkTag
                ? `underline(stroke: (paint: luma(65%), thickness: 0.45pt, dash: (0.8pt, 1.4pt)), offset: 1.5pt)[#${vInner}]`
                : vInner;
              return `    ${kCell}, ${vCell},`;
            }
            return `    [], [${escapeTypstText(line)}],`;
          });
        return [
          `#block(width: 100%, above: 2pt, below: 10pt, inset: (x: 10pt, y: 8pt), stroke: 0.6pt + luma(78%))[`,
          `  #set par(first-line-indent: 0em, justify: false, leading: 0.5em)`,
          `  #set text(font: ${quoteFontTuple}, size: ${metaSizePt}pt, weight: "${mapTypstWeight(style.roles.quote.fontWeight)}", fill: rgb("${style.roles.quote.color}")${formatTrackingArg(style.roles.quote.trackingEm)})`,
          `  #grid(columns: (26%, 1fr), column-gutter: 10pt, row-gutter: 4pt, align: (left + top, left + top),`,
          ...rows,
          `  )`,
          `]`,
        ];
      }
      if (blk.title === 'Summary' || blk.title === 'Notes') {
        return [
          `#block(width: 100%, above: 6pt, below: 12pt)[`,
          `  #set par(first-line-indent: 0em, justify: false)`,
          `  #text(font: ${quoteFontTuple}, size: ${+(style.roles.quote.fontSizePt * 1.04).toFixed(1)}pt, weight: "${mapTypstWeight(style.roles.quote.fontWeight)}", fill: rgb("${style.roles.quote.color}")${formatTrackingArg(style.roles.quote.trackingEm)})[${escapeTypstText(blk.title)}:]`,
          `  #v(2pt)`,
          `  #line(length: 100%, stroke: 0.55pt + luma(78%))`,
          `  #v(4pt)`,
          `  #pad(left: 0.4em)[`,
          `    #set par(first-line-indent: 0em, justify: ${style.roles.quote.align === 'justify' ? 'true' : 'false'}, leading: 0.6em)`,
          `    #align(${quoteAlign})[#text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.quote.fontWeight)}", fill: rgb("${style.roles.quote.color}")${formatTrackingArg(style.roles.quote.trackingEm)})[${letterBody}]]`,
          `  ]`,
          `]`,
        ];
      }
      if (style.templateId === 'ao3-classic') {
        return [
          `#pad(left: 0.6em, top: 8pt, bottom: 8pt)[#block(width: 100%, inset: (left: 1.1em, right: 0.8em, y: 2pt), stroke: (left: 1.4pt + rgb("${style.typography.accentColor}").lighten(35%)))[`,
          `  #set par(first-line-indent: 0em, justify: ${style.roles.quote.align === 'justify' ? 'true' : 'false'})`,
          `  #align(${quoteAlign})[#text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.quote.fontWeight)}", fill: rgb("${style.roles.quote.color}")${formatTrackingArg(style.roles.quote.trackingEm)})[${letterBody}]]`,
          blk.signature ? `  #align(right)[#text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, fill: rgb("${style.roles.quote.color}"))[${escapeTypstText(blk.signature)}]]` : '',
          blk.date ? `  #align(right)[#text(font: ${quoteFontTuple}, size: ${Math.max(7.5, +(style.roles.quote.fontSizePt - 0.5).toFixed(1))}pt, fill: luma(45%))[${escapeTypstText(blk.date)}]]` : '',
          `]]`,
        ];
      }
      return [
        `#pad(left: 2em, right: 1em, top: 8pt, bottom: 8pt)[`,
        `  #set par(first-line-indent: 0em, justify: ${style.roles.quote.align === 'justify' ? 'true' : 'false'})`,
        `  #align(${quoteAlign})[#text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.quote.fontWeight)}", fill: rgb("${style.roles.quote.color}")${formatTrackingArg(style.roles.quote.trackingEm)})[${letterBody}]]`,
        blk.signature ? `  #align(right)[#text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, fill: rgb("${style.roles.quote.color}"))[${escapeTypstText(blk.signature)}]]` : '',
        blk.date ? `  #align(right)[#text(font: ${quoteFontTuple}, size: ${Math.max(7.5, +(style.roles.quote.fontSizePt - 0.5).toFixed(1))}pt, fill: luma(45%))[${escapeTypstText(blk.date)}]]` : '',
        `]`,
      ];
    };

    const isAo3Preface = (b: ContentBlock) =>
      b.type === 'letter' && (b.title === 'AO3-META' || b.title === 'Summary' || b.title === 'Notes');
    let bodyStartIdx = 0;
    if (!grid.isFold && style.templateId === 'ao3-classic' && style.typography.separateMetadataPage &&
        blocks[0]?.type === 'letter' && blocks[0].title === 'AO3-META') {
      lines.push(
        '#page(columns: 1, header: none, footer: none)[',
        '  #set par(first-line-indent: 0em)',
        `  #align(center)[#text(font: ${titleFontTuple}, size: ${style.roles.chapterTitle.fontSizePt}pt, fill: rgb("${style.roles.chapterTitle.color}"))[${escapeTypstText(meta.title)}]]`,
        meta.author ? `  #align(center)[#text(font: ${authorFontTuple}, size: ${style.roles.chapterAuthor.fontSizePt}pt)[文 / ${escapeTypstText(meta.author)}]]` : '',
        '  #v(5.5mm)',
        ...renderLetterBlock(blocks[0]),
        ']',
      );
      bodyStartIdx++;
    }
    const prefaceTypstLines: string[] = [];
    if (!grid.isFold && typstColumns > 1) {
      while (bodyStartIdx < blocks.length && isAo3Preface(blocks[bodyStartIdx])) {
        prefaceTypstLines.push(...renderLetterBlock(blocks[bodyStartIdx]));
        bodyStartIdx++;
      }
    }

    const openerBlockLines = hideTitle
      ? []
      : [
          `#block(above: 0mm, below: 5.5mm, width: 100%, sticky: true)[`,
          `  #set par(first-line-indent: 0em)`,
          style.templateId === 'editorial-sans'
            ? `  #align(${chTitleAlign})[#rect(width: 10mm, height: 0.7mm, fill: rgb("${style.typography.accentColor}"))]\n  #v(2mm)`
            : '',
          effectiveChNum
            ? `  #align(${chNumAlign})[#${wrapOffset(`text(font: ${chNumFontTuple}, size: ${style.roles.chapterNum.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.chapterNum.fontWeight)}", fill: rgb("${style.roles.chapterNum.color}")${formatTrackingArg(style.roles.chapterNum.trackingEm, 0.24)})[${chNumEsc}]`, style.roles.chapterNum.offsetMm)}]\n  #v(2.5pt)`
            : '',
          `  #align(${chTitleAlign})[#${wrapOffset(`text(font: ${titleFontTuple}, size: ${style.roles.chapterTitle.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.chapterTitle.fontWeight)}", fill: rgb("${style.roles.chapterTitle.color}")${formatTrackingArg(style.roles.chapterTitle.trackingEm, 0.12)})[${chTitleEsc}]`, style.roles.chapterTitle.offsetMm)}]`,
          chSubtitleEsc
            ? `  #v(2pt)\n  #align(${chTitleAlign})[#text(font: ${authorFontTuple}, size: ${Math.max(8, +(style.roles.chapterTitle.fontSizePt * 0.65).toFixed(1))}pt, fill: rgb("${style.roles.chapterAuthor.color}"))[${chSubtitleEsc}]]`
            : '',
          author
            ? `  #v(4pt)\n  #align(${chAuthorAlign})[#${wrapOffset(`text(font: ${authorFontTuple}, size: ${style.roles.chapterAuthor.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.chapterAuthor.fontWeight)}", fill: rgb("${style.roles.chapterAuthor.color}")${formatTrackingArg(style.roles.chapterAuthor.trackingEm)})[文 / ${chAuthorEsc}]`, style.roles.chapterAuthor.offsetMm)}]`
            : '',
          openerDecor,
          `]`,
        ];

    lines.push(
      ...(hideTitle ? [] : [`#metadata((num: "${chNumStr}", title: "${chTitleStr}", author: "${chAuthorStr}")) <ch-entry>`]),
      `#metadata("${chTitleStr}") <ch-title>`,
      `#metadata(${hideTitle ? 'true' : 'false'}) <ch-hide-hdr>`,
      `#metadata((kind: "${ch.kind}", id: "${escapeTypstString(chId)}", tags: (${ch.tags.map((tag) => `"${escapeTypstString(tag)}",`).join(' ')}))) <ch-opener>`,
    );

    if (!grid.isFold && typstColumns > 1 && (openerBlockLines.length > 0 || prefaceTypstLines.length > 0)) {
      // 双栏模式下，章标题与章首 AO3 标签/Summary/Notes 跨双栏全宽置顶，下方正文双栏排布
      lines.push(
        `#place(top, scope: "parent", float: true, clearance: 5mm)[`,
        ...openerBlockLines,
        ...prefaceTypstLines,
        `]`,
      );
    } else if (openerBlockLines.length > 0) {
      lines.push(...openerBlockLines);
    }

    for (let bIdx = bodyStartIdx; bIdx < blocks.length; bIdx++) {
      const blk = blocks[bIdx];
      if (blk.type === 'scene-break') {
        lines.push(`#scene-break()`);
      } else if (blk.type === 'section') {
        const numPart = blk.number
          ? `#text(font: ${secNumFontTuple}, size: ${style.roles.sectionNum.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.sectionNum.fontWeight)}", fill: rgb("${style.roles.sectionNum.color}")${formatTrackingArg(style.roles.sectionNum.trackingEm)})[${escapeTypstText(blk.number)}]#h(2.5mm)`
          : '';
        const titlePart = `#text(font: ${secTitleFontTuple}, size: ${style.roles.sectionTitle.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.sectionTitle.fontWeight)}", fill: rgb("${style.roles.sectionTitle.color}")${formatTrackingArg(style.roles.sectionTitle.trackingEm)})[${escapeTypstText(blk.title ?? blk.raw)}]`;
        lines.push(
          `#block(above: 18pt, below: 10pt, sticky: true, width: 100%)[\n  #set par(first-line-indent: 0em)\n  #align(${sectionAlign})[${numPart}${titlePart}]\n]`,
        );
      } else if (blk.type === 'letter') {
        lines.push(...renderLetterBlock(blk));
      } else if (blk.type === 'poem') {
        const poemBody = blk.raw
          .split(/\r?\n/)
          .map((line) => renderInlineToTypst(line, { showFootnote: style.headerFooter.showFootnote, footnoteStyle: style.headerFooter.footnoteStyle, footnotes: blk.footnotes }))
          .join(' \\\n  ');
        lines.push(
          `#pad(left: 1.5em, right: 1.5em, top: 6pt, bottom: 6pt)[`,
          `  #set par(first-line-indent: 0em, justify: false)`,
          `  #align(${quoteAlign})[#text(font: ${quoteFontTuple}, size: ${style.roles.quote.fontSizePt}pt, weight: "${mapTypstWeight(style.roles.quote.fontWeight)}", fill: rgb("${style.roles.quote.color}")${formatTrackingArg(style.roles.quote.trackingEm)})[${poemBody}]]`,
          `]`,
        );
      } else if (blk.type === 'image') {
        const mappedImg = options.blockImageMap?.[blk.id];
        const safeImgPath = mappedImg && /^images\/[A-Za-z0-9._-]+$/.test(mappedImg) ? mappedImg : null;
        const { width: widthPct, maxHeight } = illustrationBox(grid, blk, style.roles.footnote.fontSizePt);
        const captionText = blk.caption?.trim() ?? '';
        const artistText = blk.artist?.trim() ?? '';
        const metaLines: string[] = [];
        if (captionText) {
          metaLines.push(
            `  #v(4pt)\n  #align(center)[#text(font: ${footnoteFontTuple}, size: ${style.roles.footnote.fontSizePt}pt, fill: rgb("${style.roles.footnote.color}"))[${escapeTypstText(captionText)}]]`,
          );
        }
        if (artistText) {
          const artistDisplay = artistText.startsWith('@') ? artistText : `插图 / ${artistText}`;
          metaLines.push(
            `  #v(${captionText ? '1.5pt' : '4pt'})\n  #align(center)[#text(font: ${footnoteFontTuple}, size: ${Math.max(6.8, +(style.roles.footnote.fontSizePt - 0.5).toFixed(1))}pt, fill: luma(48%))[${escapeTypstText(artistDisplay)}]]`,
          );
        }

        if (blk.fullPage && !grid.isFold) {
          lines.push(
            `#page(columns: 1, header: none, footer: none)[`,
            `  #set par(first-line-indent: 0em)`,
            `  #v(1fr)`,
            safeImgPath
              ? `  #align(center)[#image("${safeImgPath}", width: ${widthPct}%, height: ${maxHeight}mm, fit: "contain")]`
              : `  #align(center)[#box(width: ${widthPct}%, height: 60%, stroke: 0.5pt + luma(70%), inset: 12pt)[#align(center + horizon)[#text(size: ${style.roles.footnote.fontSizePt}pt, fill: luma(50%))[${escapeTypstText(captionText || '独立插图页占位')}]]]]`,
            ...metaLines,
            `  #v(1fr)`,
            `]`,
          );
        } else {
          lines.push(
            `#block(above: 8pt, below: 8pt, width: 100%, breakable: false)[`,
            `  #set par(first-line-indent: 0em)`,
            safeImgPath
              ? `  #align(center)[#layout(size => {
    let w = size.width * ${widthPct}%
    let pic = image("${safeImgPath}", width: w)
    if measure(pic).height > ${maxHeight}mm {
      image("${safeImgPath}", width: w, height: ${maxHeight}mm, fit: "contain")
    } else { pic }
  })]`
              : `  #align(center)[#box(width: ${widthPct}%, stroke: 0.5pt + luma(70%), inset: 8pt)[#text(size: ${style.roles.footnote.fontSizePt}pt, fill: luma(50%))[${escapeTypstText(captionText || '插图占位')}]]]`,
            ...metaLines,
            `]`,
          );
        }
      } else if (blk.type === 'paragraph') {
        const paraContent = renderInlineToTypst(blk.raw, {
          showFootnote: style.headerFooter.showFootnote,
          footnotes: blk.footnotes, footnoteStyle: style.headerFooter.footnoteStyle,
          strongColor: style.roles.bodyStrong.color,
          strongFont: strongFontTuple,
          strongWeight: mapTypstWeight(style.roles.bodyStrong.fontWeight),
          strongSizePt: style.roles.bodyStrong.fontSizePt,
        });
        if (bodyAlign !== 'left') {
          lines.push(`#align(${bodyAlign})[${paraContent}]`, '');
        } else {
          lines.push(paraContent, '');
        }
      }
    }
  }

  // 刊本信息 / Staff 页置于全书最末（版权页）
  if (!grid.isFold && project.colophon?.enabled && project.colophon.placement === 'back-matter') {
    lines.push(...buildColophonPageTypst());
  }

  // 末尾补白页（用于骑马钉凑 4 的倍数或胶装凑偶数页，无页眉页码）
  const trailingBlanks = !grid.isFold ? Math.max(0, Math.min(8, style.paper.trailingBlankPages ?? 0)) : 0;
  for (let i = 0; i < trailingBlanks; i++) {
    lines.push(`#page(header: none, footer: none, background: none, foreground: none)[]`);
  }

  return lines.filter((l) => l !== undefined).join('\n');
}
