import type {
  BookStyle,
  ChapterMeta,
  DecorationLayer,
  FontDescriptor,
  MissingFontNotice,
  PageMasterClass,
  PageScopeRule,
  TemplateApplySlices,
  TemplateRecord,
  TextRoleId,
} from '../schema/types';

export const BUILTIN_FONTS: FontDescriptor[] = [
  {
    id: 'source-han-serif-sc',
    displayName: '思源宋体 SC',
    typstFamily: 'Source Han Serif SC',
    cssClass: 'font-serif-sc',
    pool: 'body-safe',
    note: '正文推荐 · OFL',
    sample: '春风秋雨，纸页安静呼吸。',
  },
  {
    id: 'source-han-sans-sc',
    displayName: '思源黑体 SC',
    typstFamily: 'Source Han Sans SC',
    cssClass: 'font-sans-sc',
    pool: 'body-safe',
    note: '现代清晰 · OFL',
    sample: '内页网格 · 01 章节 · 132p',
  },
  {
    id: 'lxgw-wenkai',
    displayName: '霞鹜文楷',
    typstFamily: 'LXGW WenKai',
    cssClass: 'font-kai-sc',
    pool: 'display-flavor',
    note: '引文/标题 · OFL',
    sample: '一纸远信，落款清雅透气。',
  },
  {
    id: 'zhuque-fangsong',
    displayName: '朱雀仿宋',
    typstFamily: 'Zhuque Fangsong',
    cssClass: 'font-fang-sc',
    pool: 'display-flavor',
    note: '引文/书信 · OFL',
    sample: '清雅仿宋，书信与电报体。',
  },
  {
    id: 'cormorant-garamond',
    displayName: 'Cormorant Garamond',
    typstFamily: 'Cormorant Garamond',
    cssClass: 'font-en-serif',
    pool: 'display-flavor',
    note: '西文衬线 · OFL',
    sample: 'Contents · Chapter II · 01',
  },
];

export const PAGE_MASTER_META: Record<
  PageMasterClass,
  { label: string; dotClass: string; hex: string }
> = {
  'front-toc': { label: '前页与目录', dotClass: 'bg-sky-500', hex: '#0ea5e9' },
  'chapter-opener': { label: '章首页', dotClass: 'bg-violet-500', hex: '#8b5cf6' },
  'body-even': { label: '正文偶数左页', dotClass: 'bg-stone-400', hex: '#a8a29e' },
  'body-odd': { label: '正文奇数右页', dotClass: 'bg-stone-600', hex: '#57534e' },
  'special-page': { label: '间章 / 插页', dotClass: 'bg-emerald-500', hex: '#10b981' },
  'back-matter': { label: '后记与版权', dotClass: 'bg-amber-500', hex: '#f59e0b' },
};

export function createStandardStyle(): BookStyle {
  return {
    templateId: 'standard',
    paper: {
      size: 'a5',
      binding: 'perfect',
      bleedMm: 3,
      paperWeightGsm: 80,
      paperType: 'dowling',
      paperBgPreview: '#FCFBF8',
    },
    margins: {
      topMm: 22,
      bottomMm: 22,
      insideMm: 23,
      outsideMm: 18,
      mirrorOddEven: true,
    },
    typography: {
      leadingRatio: 1.8,
      paragraphGapPt: 0,
      firstLineIndentEm: 2,
      sceneBreakGapPt: 16,
      sceneBreakSymbol: '·  ·  ·',
      accentColor: '#1f1f1f',
      widowOrphanGuard: true,
    },
    headerFooter: {
      showHeader: true,
      headerEven: '未命名书稿',
      headerOddMode: 'chapter-title',
      headerOddCustom: '',
      headerLineStyle: 'solid',
      showPageNum: true,
      pageNumPos: 'outside',
      pageNumFmt: 'arabic',
      showFootnote: true,
      footnoteStyle: 'circled',
    },
    toc: {
      enabled: true,
      versoBlank: true,
      title: '目录',
      subtitle: 'CONTENTS',
      style: 'standard',
    },
    roles: {
      chapterNum: { fontId: 'source-han-serif-sc', fontWeight: 500, fontSizePt: 8.5, color: '#666666', align: 'center' },
      chapterTitle: { fontId: 'source-han-serif-sc', fontWeight: 700, fontSizePt: 15, color: '#1f1f1f', align: 'center' },
      chapterAuthor: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 8.5, color: '#777777', align: 'center' },
      sectionNum: { fontId: 'source-han-serif-sc', fontWeight: 600, fontSizePt: 11, color: '#555555', align: 'left' },
      sectionTitle: { fontId: 'source-han-serif-sc', fontWeight: 600, fontSizePt: 11, color: '#1f1f1f', align: 'left' },
      body: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 9.5, color: '#222222', align: 'justify' },
      bodyStrong: { fontId: 'source-han-serif-sc', fontWeight: 700, fontSizePt: 9.5, color: '#111111', align: 'justify' },
      quote: { fontId: 'lxgw-wenkai', fontWeight: 400, fontSizePt: 9, color: '#2f2f2f', align: 'justify' },
      footnote: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 7.5, color: '#555555', align: 'left' },
      header: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 7.6, color: '#8a857d', align: 'left' },
      pageNum: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 7.6, color: '#888888', align: 'right' },
    },
  };
}

export function createRouteModernStyle(): BookStyle {
  const base = createStandardStyle();
  return {
    ...base,
    templateId: 'route-modern',
    paper: { ...base.paper, paperBgPreview: '#FAF9F6' },
    margins: { ...base.margins, outsideMm: 17 },
    typography: {
      ...base.typography,
      leadingRatio: 1.85,
      sceneBreakSymbol: '○',
      accentColor: '#970101',
    },
    headerFooter: {
      ...base.headerFooter,
      headerLineStyle: 'dashed',
    },
    toc: {
      enabled: true,
      versoBlank: true,
      title: 'Contents',
      subtitle: 'EDITION',
      style: 'modern-serif',
    },
    roles: {
      ...base.roles,
      chapterNum: { fontId: 'cormorant-garamond', fontWeight: 600, fontSizePt: 10, color: '#970101', align: 'left' },
      chapterTitle: { fontId: 'source-han-serif-sc', fontWeight: 600, fontSizePt: 15, color: '#1c1c1c', align: 'left' },
      chapterAuthor: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 8.5, color: '#777777', align: 'left' },
      sectionNum: { fontId: 'cormorant-garamond', fontWeight: 600, fontSizePt: 18, color: '#970101', align: 'left' },
      bodyStrong: { fontId: 'source-han-serif-sc', fontWeight: 600, fontSizePt: 9.5, color: '#970101', align: 'justify' },
    },
  };
}

export function createEditorialSansStyle(): BookStyle {
  const base = createStandardStyle();
  return {
    ...base,
    templateId: 'editorial-sans',
    paper: { ...base.paper, columns: 1, paperBgPreview: '#FFFFFF' },
    margins: { ...base.margins, topMm: 20, bottomMm: 22, insideMm: 23, outsideMm: 16 },
    typography: {
      ...base.typography,
      leadingRatio: 1.75,
      paragraphGapPt: 6,
      firstLineIndentEm: 0,
      sceneBreakSymbol: '—',
      accentColor: '#2c4c64',
    },
    headerFooter: {
      ...base.headerFooter,
      headerLineStyle: 'none',
      pageNumPos: 'center',
      pageNumFmt: 'dash',
    },
    toc: {
      enabled: true,
      versoBlank: true,
      title: 'INDEX',
      subtitle: 'EDITORIAL ISSUE',
      style: 'modern-serif',
    },
    roles: {
      ...base.roles,
      chapterNum: { fontId: 'source-han-sans-sc', fontWeight: 700, fontSizePt: 8.5, color: '#2c4c64', align: 'left' },
      chapterTitle: { fontId: 'source-han-sans-sc', fontWeight: 700, fontSizePt: 16, color: '#141414', align: 'left' },
      chapterAuthor: { fontId: 'source-han-sans-sc', fontWeight: 400, fontSizePt: 8.5, color: '#666666', align: 'left' },
      sectionNum: { fontId: 'source-han-sans-sc', fontWeight: 700, fontSizePt: 11, color: '#2c4c64', align: 'left' },
      sectionTitle: { fontId: 'source-han-sans-sc', fontWeight: 600, fontSizePt: 11.5, color: '#1a1a1a', align: 'left' },
      body: { fontId: 'source-han-sans-sc', fontWeight: 400, fontSizePt: 9, color: '#242424', align: 'justify' },
      bodyStrong: { fontId: 'source-han-sans-sc', fontWeight: 700, fontSizePt: 9, color: '#2c4c64', align: 'justify' },
    },
  };
}

export function createDualColumnStyle(): BookStyle {
  const base = createStandardStyle();
  return {
    ...base,
    templateId: 'dual-column',
    paper: { ...base.paper, size: 'b5', columns: 2, paperBgPreview: '#FBFBF9' },
    margins: { ...base.margins, topMm: 22, bottomMm: 22, insideMm: 24, outsideMm: 18 },
    typography: {
      ...base.typography,
      leadingRatio: 1.7,
      paragraphGapPt: 2,
      firstLineIndentEm: 2,
      sceneBreakSymbol: '✦',
      accentColor: '#4d5e48',
    },
    headerFooter: {
      ...base.headerFooter,
      headerLineStyle: 'double',
      pageNumPos: 'outside',
      pageNumFmt: 'pad',
    },
    toc: {
      enabled: true,
      versoBlank: true,
      title: '目录',
      subtitle: 'DUAL COLUMN',
      style: 'standard',
    },
    roles: {
      ...base.roles,
      chapterNum: { fontId: 'cormorant-garamond', fontWeight: 600, fontSizePt: 10, color: '#4d5e48', align: 'center' },
      chapterTitle: { fontId: 'source-han-serif-sc', fontWeight: 700, fontSizePt: 16, color: '#1b1b1b', align: 'center' },
      sectionNum: { fontId: 'cormorant-garamond', fontWeight: 600, fontSizePt: 13, color: '#4d5e48', align: 'left' },
      sectionTitle: { fontId: 'source-han-serif-sc', fontWeight: 600, fontSizePt: 10.5, color: '#1b1b1b', align: 'left' },
      body: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 8.5, color: '#222222', align: 'justify' },
    },
  };
}

export function createAo3ClassicStyle(): BookStyle {
  const base = createStandardStyle();
  return {
    ...base,
    templateId: 'ao3-classic',
    paper: { ...base.paper, columns: 1, paperBgPreview: '#FFFFFF' },
    margins: { ...base.margins, topMm: 22, bottomMm: 22, insideMm: 22, outsideMm: 18 },
    typography: {
      ...base.typography,
      leadingRatio: 1.72,
      paragraphGapPt: 9,
      firstLineIndentEm: 0,
      sceneBreakGapPt: 16,
      sceneBreakSymbol: '—',
      accentColor: '#990000',
      separateMetadataPage: true,
    },
    headerFooter: {
      ...base.headerFooter,
      headerLineStyle: 'solid',
      pageNumPos: 'center',
      pageNumFmt: 'arabic',
      footnoteStyle: 'bracket',
    },
    toc: {
      enabled: true,
      versoBlank: true,
      title: 'Archive Index',
      subtitle: 'CHAPTERS',
      style: 'standard',
    },
    roles: {
      ...base.roles,
      chapterNum: { fontId: 'cormorant-garamond', fontWeight: 400, fontSizePt: 9, color: '#666666', align: 'center', trackingEm: 0.14 },
      chapterTitle: { fontId: 'source-han-serif-sc', fontWeight: 500, fontSizePt: 15.5, color: '#2a2a2a', align: 'center' },
      chapterAuthor: { fontId: 'cormorant-garamond', fontWeight: 400, fontSizePt: 9, color: '#555555', align: 'center' },
      sectionNum: { fontId: 'cormorant-garamond', fontWeight: 600, fontSizePt: 11, color: '#444444', align: 'left' },
      sectionTitle: { fontId: 'source-han-serif-sc', fontWeight: 600, fontSizePt: 11, color: '#2a2a2a', align: 'left' },
      body: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 9.5, color: '#2a2a2a', align: 'justify' },
      bodyStrong: { fontId: 'source-han-serif-sc', fontWeight: 700, fontSizePt: 9.5, color: '#1a1a1a', align: 'justify' },
      quote: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 8.75, color: '#2a2a2a', align: 'left' },
      footnote: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 7.5, color: '#555555', align: 'left' },
      header: { fontId: 'source-han-serif-sc', fontWeight: 400, fontSizePt: 7.5, color: '#777777', align: 'left' },
      pageNum: { fontId: 'cormorant-garamond', fontWeight: 400, fontSizePt: 8, color: '#777777', align: 'center' },
    },
  };
}

export function createBuiltinTemplates(): TemplateRecord[] {
  const now = Date.now();
  return [
    {
      id: 'builtin-standard',
      name: '素净小说（默认）',
      source: 'builtin',
      favorite: true,
      tags: ['A5', '胶装', '通用出版'],
      createdAt: now,
      updatedAt: now,
      styleSnapshot: createStandardStyle(),
      decorLayers: [
        {
          id: 'decor-std-1',
          name: '章首角花水印',
          assetId: 'builtin:botanical',
          visible: true,
          locked: false,
          zLayer: 'underlay',
          zIndex: 1,
          xPct: 74,
          yPct: 12,
          sizeMm: 18,
          rotationDeg: 0,
          opacity: 0.16,
          scope: { masterClasses: ['chapter-opener'] },
        },
      ],
      requiredFontIds: ['source-han-serif-sc', 'lxgw-wenkai'],
    },
    {
      id: 'builtin-route-modern',
      name: '现代',
      source: 'builtin',
      favorite: true,
      tags: ['A5', '现代文学', '红圈转场'],
      createdAt: now,
      updatedAt: now,
      styleSnapshot: createRouteModernStyle(),
      decorLayers: [
        {
          id: 'decor-route-1',
          name: '路线站点标章',
          assetId: 'builtin:route-badge',
          visible: true,
          locked: false,
          zLayer: 'overlay',
          zIndex: 1,
          xPct: 72,
          yPct: 10,
          sizeMm: 20,
          rotationDeg: 0,
          opacity: 0.82,
          scope: { masterClasses: ['chapter-opener', 'front-toc'] },
        },
      ],
      requiredFontIds: ['source-han-serif-sc', 'cormorant-garamond'],
    },
    {
      id: 'builtin-editorial-sans',
      name: '极简杂志',
      source: 'builtin',
      favorite: false,
      tags: ['A5', '黑体', '无缩进段距'],
      createdAt: now,
      updatedAt: now,
      styleSnapshot: createEditorialSansStyle(),
      decorLayers: [],
      requiredFontIds: ['source-han-sans-sc'],
    },
    {
      id: 'builtin-ao3-classic',
      name: 'AO3 档案风',
      source: 'builtin',
      favorite: true,
      tags: ['A5', 'AO3', '无缩进段距', '论文感'],
      createdAt: now,
      updatedAt: now,
      styleSnapshot: createAo3ClassicStyle(),
      decorLayers: [],
      requiredFontIds: ['source-han-serif-sc', 'cormorant-garamond'],
    },
    {
      id: 'builtin-dual-column',
      name: '双栏轻刊（B5 合志推荐）',
      source: 'builtin',
      favorite: false,
      tags: ['B5', '双栏', '合志/访谈'],
      createdAt: now,
      updatedAt: now,
      styleSnapshot: createDualColumnStyle(),
      decorLayers: [],
      requiredFontIds: ['source-han-serif-sc', 'cormorant-garamond'],
    },
  ];
}

/** 判断某物理页是否命中装饰或母版作用域（百页级页面类型筛选引擎） */
export function matchesPageScope(
  scope: PageScopeRule,
  ctx: {
    pageNumber: number;
    masterClass: PageMasterClass;
    chapterId?: string;
    chapterTags?: string[];
  },
): boolean {
  if (scope.excludePages?.includes(ctx.pageNumber)) return false;
  if (scope.includePages?.includes(ctx.pageNumber)) return true;

  const classHit = scope.masterClasses.includes(ctx.masterClass);
  if (!classHit) return false;

  if (scope.chapterIds && scope.chapterIds.length > 0 && ctx.chapterId) {
    if (!scope.chapterIds.includes(ctx.chapterId)) return false;
  }
  if (scope.customTags && scope.customTags.length > 0) {
    const tags = ctx.chapterTags ?? [];
    if (!scope.customTags.some((t) => tags.includes(t))) return false;
  }
  return true;
}

/** 计算目录树中每一章关联的页面类型色标（用于左侧目录彩色联动展示） */
export function getChapterLinkedMasterClasses(
  chapter: ChapterMeta,
  decorLayers: DecorationLayer[],
): PageMasterClass[] {
  const matched = new Set<PageMasterClass>();
  for (const layer of decorLayers) {
    if (!layer.visible) continue;
    if (layer.scope.chapterIds && layer.scope.chapterIds.length > 0 && !layer.scope.chapterIds.includes(chapter.id)) {
      continue;
    }
    if (layer.scope.customTags && layer.scope.customTags.length > 0) {
      if (!layer.scope.customTags.some((t) => chapter.tags.includes(t))) continue;
    }
    for (const mc of layer.scope.masterClasses) {
      if (chapter.kind === 'afterword' && mc === 'back-matter') matched.add(mc);
      else if (chapter.kind === 'interlude' && mc === 'special-page') matched.add(mc);
      else if (chapter.kind === 'chapter' && (mc === 'chapter-opener' || mc === 'body-even' || mc === 'body-odd')) {
        matched.add(mc);
      }
    }
  }
  return Array.from(matched);
}

/** 模板局部套用纯函数：允许用户自由勾选要套用的维度 */
export function mergePartialTemplate(
  currentStyle: BookStyle,
  currentDecors: DecorationLayer[],
  template: TemplateRecord,
  slices: TemplateApplySlices,
): { style: BookStyle; decorLayers: DecorationLayer[] } {
  const nextStyle: BookStyle = structuredClone(currentStyle);
  const src = template.styleSnapshot;
  if (slices.rolesAndFonts && slices.paperAndMargins && slices.headerFooterAndBreak) {
    nextStyle.templateId = src.templateId;
  }

  if (slices.paperAndMargins) {
    nextStyle.paper = structuredClone(src.paper);
    nextStyle.margins = structuredClone(src.margins);
  }
  if (slices.rolesAndFonts) {
    nextStyle.roles = structuredClone(src.roles);
    nextStyle.typography.accentColor = src.typography.accentColor;
    nextStyle.typography.leadingRatio = src.typography.leadingRatio;
    nextStyle.typography.paragraphGapPt = src.typography.paragraphGapPt;
    nextStyle.typography.firstLineIndentEm = src.typography.firstLineIndentEm;
  }
  if (slices.headerFooterAndBreak) {
    nextStyle.headerFooter = structuredClone(src.headerFooter);
    nextStyle.toc = structuredClone(src.toc);
    nextStyle.typography.sceneBreakGapPt = src.typography.sceneBreakGapPt;
    nextStyle.typography.sceneBreakSymbol = src.typography.sceneBreakSymbol;
  }

  const nextDecors = slices.decorLayers
    ? structuredClone(template.decorLayers)
    : structuredClone(currentDecors);

  return { style: nextStyle, decorLayers: nextDecors };
}

/** 缺字检测与自动回退：当导入的模板引用了本机未安装的字体时，安全回退为思源宋体并产出提示 */
export function detectMissingFonts(
  style: BookStyle,
  availableFontIds: Set<string>,
  fallbackFontId = 'source-han-serif-sc',
): { sanitizedStyle: BookStyle; missing: MissingFontNotice[] } {
  const sanitizedStyle = structuredClone(style);
  const grouped = new Map<string, TextRoleId[]>();

  (Object.keys(sanitizedStyle.roles) as TextRoleId[]).forEach((roleId) => {
    const token = sanitizedStyle.roles[roleId];
    if (!availableFontIds.has(token.fontId)) {
      const list = grouped.get(token.fontId) ?? [];
      list.push(roleId);
      grouped.set(token.fontId, list);
      token.fontId = fallbackFontId;
    }
  });

  const missing: MissingFontNotice[] = Array.from(grouped.entries()).map(
    ([requestedFontId, affectedRoles]) => ({
      requestedFontId,
      fallbackFontId,
      affectedRoles,
    }),
  );

  return { sanitizedStyle, missing };
}
