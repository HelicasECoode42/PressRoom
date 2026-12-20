export type TemplateId = 'standard' | 'route-modern' | 'editorial-sans' | 'dual-column' | 'ao3-classic';
export type CanvasEditMode = 'preview' | 'text' | 'spacing' | 'decor';
export type BindingType = 'perfect' | 'smyth-sewn' | 'saddle-stitch' | 'exposed-spine';
export type PaperSize = 'a5' | 'b6' | 'a6' | 'b5' | 'fold' | 'custom';
export type FoldKind = 'accordion' | 'tri-roll';
export type AlignMode = 'left' | 'center' | 'right' | 'justify';
export type HeaderLineStyle = 'solid' | 'dashed' | 'double' | 'none';
export type PageNumFormat = 'arabic' | 'dash' | 'pad' | 'cn';
export type PageNumPosition = 'outside' | 'center' | 'inside';

/** 页面类型母版分类（用于百页级筛选 & 左侧目录树彩色联动） */
export type PageMasterClass =
  | 'front-toc'
  | 'chapter-opener'
  | 'body-even'
  | 'body-odd'
  | 'special-page'
  | 'back-matter';

export interface PageScopeRule {
  masterClasses: PageMasterClass[];
  chapterIds?: string[];
  customTags?: string[];
  includePages?: number[];
  excludePages?: number[];
}

export type TextRoleId =
  | 'chapterNum'
  | 'chapterTitle'
  | 'chapterAuthor'
  | 'sectionNum'
  | 'sectionTitle'
  | 'body'
  | 'bodyStrong'
  | 'quote'
  | 'footnote'
  | 'header'
  | 'pageNum';

export interface TextRoleToken {
  fontId: string;
  fontWeight: 300 | 400 | 500 | 600 | 700;
  /** 独立字号；roles.body.fontSizePt 为全书正文字号与版心网格的唯一真相源 */
  fontSizePt: number;
  color: string;
  align: AlignMode;
  trackingEm?: number;
  offsetMm?: { dx: number; dy: number };
}

export type BlockType =
  | 'paragraph'
  | 'section'
  | 'scene-break'
  | 'letter'
  | 'poem'
  | 'image';

export interface ContentBlock {
  id: string;
  type: BlockType;
  /** 保留原始行内标记（如 **加粗**、[^1]），用于活预览展开与逐字节保真 */
  raw: string;
  footnotes?: Record<string, string>;
  number?: string;
  title?: string;
  signature?: string;
  date?: string;
  assetId?: string;
  widthPercent?: number;
  caption?: string;
  /** 可选画师署名（留空时不渲染，不强制显示 @） */
  artist?: string;
  /** 轻小说式独立插图页：独占一页、无页眉页码、居中展示 */
  fullPage?: boolean;
}

export type ChapterKind = 'preface' | 'chapter' | 'interlude' | 'afterword';

export interface ChapterMeta {
  id: string;
  kind: ChapterKind;
  number?: string;
  title: string;
  subtitle?: string;
  /** 合志支持：单篇独立作者署名（留空时沿用全书默认作者） */
  author?: string;
  useChapterByline?: boolean;
  /** 隐藏章首标题与页眉且不进目录（适合自由扉页、题词页或自定义 Staff 页） */
  hideTitle?: boolean;
  tags: string[];
  wordCount: number;
}

export interface DecorationLayer {
  id: string;
  name: string;
  /** 'builtin:botanical' | 'builtin:route-badge' | IndexedDB assetId */
  assetId: string;
  visible: boolean;
  locked: boolean;
  zLayer: 'underlay' | 'overlay';
  zIndex: number;
  xPct: number;
  yPct: number;
  sizeMm: number;
  rotationDeg: number;
  opacity: number;
  scope: PageScopeRule;
}

export interface BookStyle {
  templateId: TemplateId;
  paper: {
    size: PaperSize;
    customMm?: { width: number; height: number };
    /** N 折页折数（2–6 折，仅 size === 'fold' 时生效） */
    foldPanels?: number;
    /** 折页工艺：accordion = 等宽风琴折/对折；tri-roll = 包心三折页（卷折 97+100+100mm） */
    foldKind?: FoldKind;
    /** N 折页展开总宽与高（默认 A4 横向 297×210mm） */
    foldSheetMm?: { width: number; height: number };
    /** 折页第 1 折留作封面（正文自动从第 2 折起排，不占用封面折面） */
    foldReserveCoverSide?: boolean;
    /** 内页栏数（1 = 单栏，2 = 双栏轻刊） */
    columns?: 1 | 2;
    binding: BindingType;
    bleedMm: 0 | 3 | 5;
    paperWeightGsm: 70 | 80 | 100;
    /** Optional measured thickness of one leaf, in mm. */
    sheetThicknessMm?: number;
    paperType: 'dowling' | 'bulky-novel' | 'coated';
    /** 末尾手动/自动补充的空白尾页数（用于骑马钉凑 4 的倍数或胶装凑偶数页） */
    trailingBlankPages?: number;
    paperBgPreview: string;
  };
  margins: {
    topMm: number;
    bottomMm: number;
    insideMm: number;
    outsideMm: number;
    mirrorOddEven: boolean;
  };
  typography: {
    leadingRatio: number;
    paragraphGapPt: number;
    firstLineIndentEm: number;
    separateMetadataPage?: boolean;
    sceneBreakGapPt: number;
    sceneBreakSymbol: string;
    accentColor: string;
    widowOrphanGuard: boolean;
  };
  headerFooter: {
    showHeader: boolean;
    headerEven: string;
    headerOddMode: 'chapter-title' | 'custom' | 'none';
    headerOddCustom: string;
    headerLineStyle: HeaderLineStyle;
    showPageNum: boolean;
    pageNumPos: PageNumPosition;
    pageNumFmt: PageNumFormat;
    showFootnote: boolean;
    footnoteStyle: 'circled' | 'bracket';
  };
  toc: {
    enabled: boolean;
    versoBlank: boolean;
    title: string;
    subtitle: string;
    style: 'standard' | 'modern-serif';
    /** 可选前置扉页 / 书名标题页（排在目录之前，默认关闭） */
    titlePageEnabled?: boolean;
    /** 扉页背面留白（与 titlePageEnabled 配合，确保后续页从奇数右页起排） */
    titlePageVersoBlank?: boolean;
    /** 扉页自定义主标题（留空时自动跟随 book.meta.title） */
    titlePageTitle?: string;
    /** 扉页副标题 / 题词（可选） */
    titlePageSubtitle?: string;
  };
  /** 11 类核心文本角色（roles.body.fontSizePt 与版心严格单源联动） */
  roles: Record<TextRoleId, TextRoleToken>;
}

export interface BookSnapshot {
  id: string;
  label: string;
  createdAt: number;
  style: BookStyle;
  decorLayers: DecorationLayer[];
}

export type ColophonLayout = 'minimal' | 'ruled' | 'sidebar';
export type ColophonPlacement = 'toc-verso' | 'back-matter';
export type ColophonVerticalAlign = 'top' | 'center' | 'bottom';

export interface ColophonRow {
  label: string;
  value: string;
}

export interface ColophonConfig {
  enabled: boolean;
  placement: ColophonPlacement;
  layout: ColophonLayout;
  /** 垂直位置：偏上 / 居中 / 偏下（默认 center） */
  verticalAlign?: ColophonVerticalAlign;
  /** 可选独立字号（pt）；留空时跟随「文字角色 → 引文 / AO3档案」字号 */
  fontSizePt?: number;
  heading: string;
  subtitle?: string;
  rows: ColophonRow[];
  notice: string;
}

export interface CoverAdaptationSettings {
  method: 'stretch' | 'color' | 'mirror' | 'gradient';
  direction: 'both' | 'left' | 'right';
  sampleWidthMm: number;
  color: string;
  endColor: string;
  cropAnchor: number;
  confirmedKey?: string;
}

export interface CoverMockupConfig {
  mode: 'split' | 'full-spread';
  frontAssetId?: string;
  backAssetId?: string;
  spineBgAssetId?: string;
  fullSpreadAssetId?: string;
  /** Bleed included in the artist's source image, in mm. */
  sourceBleedMm?: number;
  /** Confirmed source spine. Kept stable when the manuscript page count changes. */
  sourceSpineMm?: number;
  sourceTrimWidthMm?: number;
  sourceTrimHeightMm?: number;
  sourceSpineMethod?: 'image' | 'manual';
  printerSpineMm?: number;
  adaptation?: CoverAdaptationSettings;
  bgColor: string;
  spineColor: string;
  showSpineText?: boolean;
  spineText?: string;
  spineTextColor?: string;
  spineTextSize?: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface BookProject {
  id: string;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  /** 是否为多作者合志模式 */
  isAnthology: boolean;
  meta: {
    title: string;
    subtitle?: string;
    author: string;
    hidePersonalByline?: boolean;
    hideChapterNumber?: boolean;
    editionNote?: string;
  };
  chapterOrder: string[];
  chapters: Record<string, ChapterMeta>;
  style: BookStyle;
  decorLayers: DecorationLayer[];
  snapshots: BookSnapshot[];
  /** 轻量封面/封底/背景导入与三视图预览配置（不做复杂封面排版） */
  cover?: CoverMockupConfig;
  /** 刊本信息 / Staff 页配置（可置于目录背面或全书最末，与插图画师自动联动） */
  colophon?: ColophonConfig;
  /** 软删除时间戳：进入回收站的书不再出现在书架，可恢复或彻底删除 */
  trashedAt?: number;
}

export interface TemplateRecord {
  id: string;
  name: string;
  source: 'builtin' | 'user-created' | 'imported';
  favorite: boolean;
  tags: string[];
  author?: string;
  createdAt: number;
  updatedAt: number;
  styleSnapshot: BookStyle;
  decorLayers: DecorationLayer[];
  requiredFontIds: string[];
}

export interface TemplateApplySlices {
  paperAndMargins: boolean;
  rolesAndFonts: boolean;
  headerFooterAndBreak: boolean;
  decorLayers: boolean;
}

export interface FontDescriptor {
  id: string;
  displayName: string;
  typstFamily: string;
  cssClass: string;
  pool: 'body-safe' | 'display-flavor' | 'user-uploaded';
  note: string;
  sample: string;
}

export interface MissingFontNotice {
  requestedFontId: string;
  fallbackFontId: string;
  affectedRoles: TextRoleId[];
}
