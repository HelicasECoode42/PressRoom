import { z } from 'zod';
import type {
  BookProject,
  BookStyle,
  ChapterMeta,
  ColophonConfig,
  ContentBlock,
  CoverMockupConfig,
  DecorationLayer,
  FontDescriptor,
  PageMasterClass,
  TemplateRecord,
  TextRoleId,
  TextRoleToken,
} from './types';
import { createStandardStyle } from '../style/presets';

/**
 * 本地库、导入模板、备份包都是"外部输入"：
 * 它们可能来自旧版本、被手改过的 JSON，或别人分享的 .press-template.json。
 * 这一层负责把它们收敛回当前 schema，异常数据被丢弃或回退，而不是让 UI 崩在渲染中途。
 */

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const SAFE_FONT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const SAFE_CSS_CLASS = /^[A-Za-z0-9_-][A-Za-z0-9 _-]{0,63}$/;

export const SCHEMA_VERSION = 2;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value.trim());
}

/** 只接受 #rgb / #rgba / #rrggbb / #rrggbbaa，其余一律回退，避免把任意字符串拼进 style 属性 */
export function safeColor(value: unknown, fallback: string): string {
  return isHexColor(value) ? value.trim() : fallback;
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function safeId(value: unknown, fallback: string): string {
  return typeof value === 'string' && SAFE_ID.test(value) ? value : fallback;
}

export function safeText(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== 'string') return fallback;
  return value.slice(0, maxLength);
}

/** 导出文件名不能带路径分隔符与控制字符，否则 download 属性在部分系统上会失效 */
export function sanitizeFilename(value: unknown, fallback = 'book'): string {
  const base = typeof value === 'string' ? value : '';
  const cleaned = base
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

/**
 * 净化上传或从备份恢复的 SVG 装饰图：
 * 剥离脚本标签、事件处理器、foreignObject 及危险协议链接，保留纯矢量图形。
 */
export function sanitizeSvgMarkup(svgText: string): string {
  return svgText
    .replace(/<\s*(script|foreignObject|iframe|object|embed|meta|link)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|foreignObject|iframe|object|embed|meta|link)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html|https?:)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html|https?:)[^']*')/gi, '');
}

type Plain = Record<string, unknown>;

const isPlain = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v);

function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlain(patch) || !isPlain(base)) return base;
  const out: Plain = { ...(base as unknown as Plain) };
  for (const [key, value] of Object.entries(patch)) {
    const current = (base as unknown as Plain)[key];
    if (isPlain(current) && isPlain(value)) out[key] = deepMerge(current, value);
    else if (value !== undefined && value !== null && !isPlain(current)) out[key] = value;
  }
  return out as unknown as T;
}

/* ---------------------------------- 正文块 --------------------------------- */

const blockSchema = z
  .object({
    id: z.string().min(1).max(160),
    type: z.enum(['paragraph', 'section', 'scene-break', 'letter', 'poem', 'image']),
    raw: z.string(),
    footnotes: z.record(z.string(), z.string()).optional(),
    number: z.string().max(64).optional(),
    title: z.string().max(400).optional(),
    signature: z.string().max(400).optional(),
    date: z.string().max(120).optional(),
    assetId: z.string().max(160).optional(),
    widthPercent: z.number().optional(),
    caption: z.string().max(400).optional(),
    artist: z.string().max(120).optional(),
    fullPage: z.boolean().optional(),
  })
  .passthrough();

export function sanitizeBlocks(input: unknown): ContentBlock[] {
  if (!Array.isArray(input)) return [];
  const used = new Set<string>();
  const out: ContentBlock[] = [];
  for (const item of input) {
    const parsed = blockSchema.safeParse(item);
    if (!parsed.success) continue;
    let id = safeId(parsed.data.id, `blk-${out.length}`);
    if (used.has(id)) id = `${id}-${out.length}`;
    used.add(id);
    out.push({
      ...(parsed.data as ContentBlock),
      id,
      raw: parsed.data.raw,
      type: parsed.data.type,
    });
  }
  return out;
}

/* --------------------------------- 装饰图层 -------------------------------- */

const MASTER_CLASSES: PageMasterClass[] = [
  'front-toc',
  'chapter-opener',
  'body-even',
  'body-odd',
  'special-page',
  'back-matter',
];

const masterClassSchema = z.enum([
  'front-toc',
  'chapter-opener',
  'body-even',
  'body-odd',
  'special-page',
  'back-matter',
]);

export function sanitizeDecorLayers(input: unknown, limit = 60): DecorationLayer[] {
  if (!Array.isArray(input)) return [];
  const out: DecorationLayer[] = [];
  for (const raw of input.slice(0, limit)) {
    if (!isPlain(raw)) continue;
    const id = safeId(raw.id, '');
    if (!id || out.some((layer) => layer.id === id)) continue;
    const scopeRaw = isPlain(raw.scope) ? raw.scope : {};
    const masterClasses = Array.isArray(scopeRaw.masterClasses)
      ? Array.from(
          new Set(
            scopeRaw.masterClasses.filter(
              (mc): mc is PageMasterClass => masterClassSchema.safeParse(mc).success,
            ),
          ),
        )
      : [];
    const assetIdRaw = typeof raw.assetId === 'string' ? raw.assetId : '';
    const assetId = /^(builtin:[A-Za-z0-9-]+|[A-Za-z0-9._:-]+)$/.test(assetIdRaw) ? assetIdRaw : '';
    const strArray = (val: unknown, max: number) =>
      Array.isArray(val)
        ? Array.from(new Set(val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((s) => s.slice(0, 120)))).slice(0, max)
        : undefined;
    const numArray = (val: unknown, max: number) =>
      Array.isArray(val)
        ? Array.from(new Set(val.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 9999))).slice(0, max)
        : undefined;
    const chapterIds = strArray(scopeRaw.chapterIds, 200);
    const customTags = strArray(scopeRaw.customTags, 50);
    const includePages = numArray(scopeRaw.includePages, 200);
    const excludePages = numArray(scopeRaw.excludePages, 200);
    out.push({
      id,
      name: safeText(raw.name, '装饰图', 80),
      assetId,
      visible: raw.visible !== false,
      locked: raw.locked === true,
      zLayer: raw.zLayer === 'underlay' ? 'underlay' : 'overlay',
      zIndex: clampNumber(raw.zIndex, out.length + 1, -999, 999),
      xPct: clampNumber(raw.xPct, 20, -40, 140),
      yPct: clampNumber(raw.yPct, 20, -40, 140),
      sizeMm: clampNumber(raw.sizeMm, 30, 2, 420),
      rotationDeg: clampNumber(raw.rotationDeg, 0, -360, 360),
      opacity: clampNumber(raw.opacity, 0.8, 0.02, 1),
      scope: {
        masterClasses,
        ...(chapterIds?.length ? { chapterIds } : {}),
        ...(customTags?.length ? { customTags } : {}),
        ...(includePages?.length ? { includePages } : {}),
        ...(excludePages?.length ? { excludePages } : {}),
      },
    });
  }
  return out;
}

/* ---------------------------------- 样式 ---------------------------------- */

const ALIGN_MODES = ['left', 'center', 'right', 'justify'] as const;
const TEMPLATE_IDS = ['standard', 'route-modern', 'editorial-sans', 'dual-column', 'ao3-classic'] as const;
const PAPER_SIZES = ['a5', 'b6', 'a6', 'b5', 'fold', 'custom'] as const;
const BINDINGS = ['perfect', 'smyth-sewn', 'saddle-stitch', 'exposed-spine'] as const;
const HEADER_LINES = ['solid', 'dashed', 'double', 'none'] as const;
const PAGE_NUM_POS = ['outside', 'center', 'inside'] as const;
const PAGE_NUM_FMT = ['arabic', 'dash', 'pad', 'cn'] as const;
const PAPER_TYPES = ['dowling', 'bulky-novel', 'coated'] as const;
const TOC_STYLES = ['standard', 'modern-serif'] as const;

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function sanitizeRoleToken(raw: unknown, fallback: TextRoleToken): TextRoleToken {
  if (!isPlain(raw)) return { ...fallback };
  return {
    fontId: typeof raw.fontId === 'string' && SAFE_FONT_ID.test(raw.fontId) ? raw.fontId : fallback.fontId,
    fontWeight: ([300, 400, 500, 600, 700] as const).includes(raw.fontWeight as 400)
      ? (raw.fontWeight as TextRoleToken['fontWeight'])
      : fallback.fontWeight,
    fontSizePt: clampNumber(raw.fontSizePt, fallback.fontSizePt, 5, 72),
    color: safeColor(raw.color, fallback.color),
    align: pickEnum(raw.align, ALIGN_MODES, fallback.align),
    trackingEm:
      raw.trackingEm === undefined ? fallback.trackingEm : clampNumber(raw.trackingEm, 0, -0.2, 2),
    offsetMm: isPlain(raw.offsetMm)
      ? {
          dx: clampNumber(raw.offsetMm.dx, 0, -50, 50),
          dy: clampNumber(raw.offsetMm.dy, 0, -50, 50),
        }
      : fallback.offsetMm,
  };
}

export function sanitizeStyle(raw: unknown, fallback: BookStyle = createStandardStyle()): BookStyle {
  const merged = deepMerge(fallback, raw);

  merged.templateId = pickEnum(merged.templateId, TEMPLATE_IDS, fallback.templateId);
  merged.paper.size = pickEnum(merged.paper.size, PAPER_SIZES, fallback.paper.size);
  merged.paper.binding = pickEnum(merged.paper.binding, BINDINGS, fallback.paper.binding);
  merged.paper.bleedMm = ([0, 3, 5] as const).includes(merged.paper.bleedMm as 3)
    ? (merged.paper.bleedMm as 0 | 3 | 5)
    : 3;
  merged.paper.paperWeightGsm = ([70, 80, 100] as const).includes(merged.paper.paperWeightGsm as 80)
    ? (merged.paper.paperWeightGsm as 70 | 80 | 100)
    : 80;
  merged.paper.sheetThicknessMm = typeof merged.paper.sheetThicknessMm === 'number' &&
    Number.isFinite(merged.paper.sheetThicknessMm) && merged.paper.sheetThicknessMm >= 0.01 &&
    merged.paper.sheetThicknessMm <= 1 ? merged.paper.sheetThicknessMm : undefined;
  merged.paper.paperType = pickEnum(merged.paper.paperType, PAPER_TYPES, 'dowling');
  merged.paper.columns = merged.paper.columns === 2 ? 2 : 1;
  merged.paper.paperBgPreview = safeColor(merged.paper.paperBgPreview, fallback.paper.paperBgPreview);
  if (isPlain(merged.paper.customMm)) {
    merged.paper.customMm = {
      width: clampNumber((merged.paper.customMm as Plain).width, 140, 60, 600),
      height: clampNumber((merged.paper.customMm as Plain).height, 210, 60, 600),
    };
  }
  if (isPlain(merged.paper.foldSheetMm)) {
    merged.paper.foldSheetMm = {
      width: clampNumber((merged.paper.foldSheetMm as Plain).width, 297, 100, 1200),
      height: clampNumber((merged.paper.foldSheetMm as Plain).height, 210, 100, 1200),
    };
  }
  merged.paper.foldPanels = Math.round(clampNumber(merged.paper.foldPanels, 3, 2, 6));
  merged.paper.foldKind = merged.paper.foldKind === 'tri-roll' ? 'tri-roll' : 'accordion';
  merged.paper.foldReserveCoverSide = merged.paper.foldReserveCoverSide === true;
  merged.paper.trailingBlankPages = Math.round(clampNumber(merged.paper.trailingBlankPages, 0, 0, 8));

  merged.margins.topMm = clampNumber(merged.margins.topMm, 20, 0, 120);
  merged.margins.bottomMm = clampNumber(merged.margins.bottomMm, 20, 0, 120);
  merged.margins.insideMm = clampNumber(merged.margins.insideMm, 22, 0, 120);
  merged.margins.outsideMm = clampNumber(merged.margins.outsideMm, 18, 0, 120);
  merged.margins.mirrorOddEven = merged.margins.mirrorOddEven !== false;

  merged.typography.separateMetadataPage = merged.typography.separateMetadataPage === true;
  merged.typography.leadingRatio = clampNumber(merged.typography.leadingRatio, 1.7, 1.05, 2.6);
  merged.typography.paragraphGapPt = clampNumber(merged.typography.paragraphGapPt, 0, 0, 36);
  merged.typography.firstLineIndentEm = clampNumber(merged.typography.firstLineIndentEm, 2, 0, 4);
  merged.typography.sceneBreakGapPt = clampNumber(merged.typography.sceneBreakGapPt, 8, 0, 60);
  merged.typography.sceneBreakSymbol = safeText(merged.typography.sceneBreakSymbol, '○', 8);
  merged.typography.accentColor = safeColor(merged.typography.accentColor, fallback.typography.accentColor);
  merged.typography.widowOrphanGuard = merged.typography.widowOrphanGuard !== false;

  merged.headerFooter.showHeader = merged.headerFooter.showHeader !== false;
  merged.headerFooter.headerEven = safeText(
    merged.headerFooter.headerEven,
    fallback.headerFooter.headerEven,
    200,
  );
  merged.headerFooter.headerOddMode =
    merged.headerFooter.headerOddMode === 'custom'
      ? 'custom'
      : merged.headerFooter.headerOddMode === 'none'
        ? 'none'
        : 'chapter-title';
  merged.headerFooter.headerOddCustom = safeText(merged.headerFooter.headerOddCustom, '', 200);
  merged.headerFooter.headerLineStyle = pickEnum(
    merged.headerFooter.headerLineStyle,
    HEADER_LINES,
    fallback.headerFooter.headerLineStyle,
  );
  merged.headerFooter.showPageNum = merged.headerFooter.showPageNum !== false;
  merged.headerFooter.pageNumPos = pickEnum(
    merged.headerFooter.pageNumPos,
    PAGE_NUM_POS,
    fallback.headerFooter.pageNumPos,
  );
  merged.headerFooter.pageNumFmt = pickEnum(
    merged.headerFooter.pageNumFmt,
    PAGE_NUM_FMT,
    fallback.headerFooter.pageNumFmt,
  );
  merged.headerFooter.showFootnote = merged.headerFooter.showFootnote !== false;
  merged.headerFooter.footnoteStyle = merged.headerFooter.footnoteStyle === 'circled' ? 'circled' : 'bracket';

  merged.toc.enabled = merged.toc.enabled !== false;
  merged.toc.versoBlank = merged.toc.versoBlank !== false;
  merged.toc.title = safeText(merged.toc.title, '目 录', 60);
  merged.toc.subtitle = safeText(merged.toc.subtitle, '', 120);
  merged.toc.style = pickEnum(merged.toc.style, TOC_STYLES, 'standard');
  merged.toc.titlePageEnabled = merged.toc.titlePageEnabled === true;
  merged.toc.titlePageVersoBlank = merged.toc.titlePageVersoBlank !== false;
  merged.toc.titlePageTitle = typeof merged.toc.titlePageTitle === 'string' ? safeText(merged.toc.titlePageTitle, '', 80) : '';
  merged.toc.titlePageSubtitle = typeof merged.toc.titlePageSubtitle === 'string' ? safeText(merged.toc.titlePageSubtitle, '', 120) : '';

  for (const roleId of Object.keys(fallback.roles) as TextRoleId[]) {
    merged.roles[roleId] = sanitizeRoleToken(merged.roles?.[roleId], fallback.roles[roleId]);
  }
  return merged;
}

/* -------------------------------- 章节与书稿 ------------------------------- */

const chapterSchema = z.object({
  id: z.string().min(1).max(160),
  kind: z.enum(['preface', 'chapter', 'interlude', 'afterword']).catch('chapter'),
  number: z.string().max(64).optional(),
  title: z.string().max(400).catch('未命名章节'),
  subtitle: z.string().max(400).optional(),
  author: z.string().max(200).optional(),
  useChapterByline: z.boolean().optional(),
  hideTitle: z.boolean().optional(),
  tags: z.array(z.string().max(40)).max(20).catch([]),
  wordCount: z.number().catch(0),
});

function sanitizeChapter(raw: unknown, key: string): ChapterMeta | null {
  const parsed = chapterSchema.safeParse(raw);
  if (!parsed.success) return null;
  const id = SAFE_ID.test(key) ? key : safeId(parsed.data.id, '');
  if (!id) return null;
  return {
    ...parsed.data,
    id,
    wordCount: Math.max(0, Math.round(clampNumber(parsed.data.wordCount, 0, 0, 100_000_000))),
  };
}

function sanitizeColophonConfig(raw: unknown): ColophonConfig | undefined {
  if (!isPlain(raw)) return undefined;
  const rowsIn = Array.isArray(raw.rows) ? raw.rows.slice(0, 24) : [];
  const rows = rowsIn
    .filter(isPlain)
    .map((r) => ({
      label: safeText(r.label, '', 40),
      value: safeText(r.value, '', 200),
    }));
  return {
    enabled: raw.enabled === true,
    placement: raw.placement === 'back-matter' ? 'back-matter' : 'toc-verso',
    layout: raw.layout === 'ruled' ? 'ruled' : raw.layout === 'sidebar' ? 'sidebar' : 'minimal',
    verticalAlign: raw.verticalAlign === 'top' ? 'top' : raw.verticalAlign === 'bottom' ? 'bottom' : 'center',
    ...(typeof raw.fontSizePt === 'number' && Number.isFinite(raw.fontSizePt)
      ? { fontSizePt: clampNumber(raw.fontSizePt, 9, 6.5, 16) }
      : {}),
    heading: safeText(raw.heading, '', 80),
    subtitle: typeof raw.subtitle === 'string' ? safeText(raw.subtitle, '', 60) : '',
    rows,
    notice: safeText(raw.notice, '', 400),
  };
}

function sanitizeCoverConfig(raw: unknown): CoverMockupConfig | undefined {
  if (!isPlain(raw)) return undefined;
  const optId = (v: unknown) => (typeof v === 'string' && SAFE_ID.test(v) ? v : undefined);
  return {
    mode: raw.mode === 'full-spread' ? 'full-spread' : 'split',
    frontAssetId: optId(raw.frontAssetId),
    backAssetId: optId(raw.backAssetId),
    spineBgAssetId: optId(raw.spineBgAssetId),
    fullSpreadAssetId: optId(raw.fullSpreadAssetId),
    sourceBleedMm: clampNumber(raw.sourceBleedMm, 3, 0, 50),
    sourceSpineMm: typeof raw.sourceSpineMm === 'number' && Number.isFinite(raw.sourceSpineMm)
      ? clampNumber(raw.sourceSpineMm, 0, 0, 500) : undefined,
    sourceTrimWidthMm: typeof raw.sourceTrimWidthMm === 'number' && Number.isFinite(raw.sourceTrimWidthMm)
      ? clampNumber(raw.sourceTrimWidthMm, 148, 60, 600) : undefined,
    sourceTrimHeightMm: typeof raw.sourceTrimHeightMm === 'number' && Number.isFinite(raw.sourceTrimHeightMm)
      ? clampNumber(raw.sourceTrimHeightMm, 210, 60, 600) : undefined,
    sourceSpineMethod: raw.sourceSpineMethod === 'image' || raw.sourceSpineMethod === 'manual'
      ? raw.sourceSpineMethod : undefined,
    printerSpineMm: typeof raw.printerSpineMm === 'number' && Number.isFinite(raw.printerSpineMm)
      ? clampNumber(raw.printerSpineMm, 0, 0, 500) : undefined,
    adaptation: isPlain(raw.adaptation) ? {
      method: pickEnum(raw.adaptation.method, ['stretch', 'color', 'mirror', 'gradient'] as const, 'stretch'),
      direction: pickEnum(raw.adaptation.direction, ['both', 'left', 'right'] as const, 'both'),
      sampleWidthMm: clampNumber(raw.adaptation.sampleWidthMm, 0.5, 0.1, 20),
      color: safeColor(raw.adaptation.color, '#292524'),
      endColor: safeColor(raw.adaptation.endColor, '#292524'),
      cropAnchor: clampNumber(raw.adaptation.cropAnchor, 0.5, 0, 1),
      confirmedKey: typeof raw.adaptation.confirmedKey === 'string' && raw.adaptation.confirmedKey.length < 2000
        ? raw.adaptation.confirmedKey : undefined,
    } : undefined,
    bgColor: safeColor(raw.bgColor, '#f4f1ea'),
    spineColor: safeColor(raw.spineColor, '#292524'),
    showSpineText: raw.showSpineText !== false,
    spineText: typeof raw.spineText === 'string' ? safeText(raw.spineText, '', 80) : undefined,
    spineTextColor: safeColor(raw.spineTextColor, '#ffffff'),
    spineTextSize: clampNumber(raw.spineTextSize, 10, 6, 18),
    zoom: clampNumber(raw.zoom, 1, 0.5, 2.5),
    offsetX: clampNumber(raw.offsetX, 0, -50, 50),
    offsetY: clampNumber(raw.offsetY, 0, -50, 50),
  };
}

export function sanitizeProject(raw: unknown): BookProject | null {
  if (!isPlain(raw)) return null;
  const id = typeof raw.id === 'string' && SAFE_ID.test(raw.id) ? raw.id : '';
  if (!id) return null;

  const chaptersIn = isPlain(raw.chapters) ? raw.chapters : {};
  const chapters: Record<string, ChapterMeta> = {};
  for (const [key, value] of Object.entries(chaptersIn)) {
    const chapter = sanitizeChapter(value, key);
    if (chapter) chapters[chapter.id] = chapter;
  }

  const declaredOrder = Array.isArray(raw.chapterOrder)
    ? raw.chapterOrder.filter((cid): cid is string => typeof cid === 'string' && !!chapters[cid])
    : [];
  const chapterOrder = Array.from(new Set(declaredOrder));
  for (const chapterId of Object.keys(chapters)) {
    if (!chapterOrder.includes(chapterId)) chapterOrder.push(chapterId);
  }
  if (chapterOrder.length === 0) return null;

  const meta = isPlain(raw.meta) ? raw.meta : {};
  const now = Date.now();
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    createdAt: clampNumber(raw.createdAt, now, 0, Number.MAX_SAFE_INTEGER),
    updatedAt: clampNumber(raw.updatedAt, now, 0, Number.MAX_SAFE_INTEGER),
    isAnthology: raw.isAnthology === true,
    meta: {
      title: safeText(meta.title, '未命名书籍', 200) || '未命名书籍',
      subtitle: typeof meta.subtitle === 'string' ? safeText(meta.subtitle, '', 200) : undefined,
      author: safeText(meta.author, '', 200),
      hidePersonalByline: meta.hidePersonalByline === true,
      hideChapterNumber: meta.hideChapterNumber === true,
      editionNote: typeof meta.editionNote === 'string' ? safeText(meta.editionNote, '', 200) : undefined,
    },
    chapterOrder,
    chapters,
    style: sanitizeStyle(raw.style),
    decorLayers: sanitizeDecorLayers(raw.decorLayers),
    snapshots: [],
    ...(raw.cover ? { cover: sanitizeCoverConfig(raw.cover) } : {}),
    ...(raw.colophon ? { colophon: sanitizeColophonConfig(raw.colophon) } : {}),
    ...(typeof raw.trashedAt === 'number' ? { trashedAt: raw.trashedAt } : {}),
  };
}

/* ---------------------------------- 模板 ---------------------------------- */

export function sanitizeTemplate(raw: unknown): TemplateRecord | null {
  if (!isPlain(raw)) return null;
  const id = typeof raw.id === 'string' && SAFE_ID.test(raw.id) ? raw.id : '';
  const name = safeText(raw.name, '', 80).trim();
  if (!id || !name) return null;
  if (!isPlain(raw.styleSnapshot)) return null;
  const now = Date.now();
  return {
    id,
    name,
    source: pickEnum(raw.source, ['builtin', 'user-created', 'imported'] as const, 'imported'),
    favorite: raw.favorite === true,
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 10).map((tag) => tag.slice(0, 24))
      : [],
    author: typeof raw.author === 'string' ? safeText(raw.author, '', 80) : undefined,
    createdAt: clampNumber(raw.createdAt, now, 0, Number.MAX_SAFE_INTEGER),
    updatedAt: clampNumber(raw.updatedAt, now, 0, Number.MAX_SAFE_INTEGER),
    styleSnapshot: sanitizeStyle(raw.styleSnapshot),
    decorLayers: sanitizeDecorLayers(raw.decorLayers),
    requiredFontIds: Array.isArray(raw.requiredFontIds)
      ? raw.requiredFontIds
          .filter((fontId): fontId is string => typeof fontId === 'string' && SAFE_FONT_ID.test(fontId))
          .slice(0, 24)
      : [],
  };
}

/* ---------------------------------- 字体 ---------------------------------- */

export function sanitizeFontDescriptor(raw: unknown): FontDescriptor | null {
  if (!isPlain(raw)) return null;
  const id = typeof raw.id === 'string' && SAFE_FONT_ID.test(raw.id) ? raw.id : '';
  if (!id) return null;
  return {
    id,
    displayName: safeText(raw.displayName, '本地字体', 80),
    // 该字符串会进入 Typst 的 font 元组，只保留安全的字体族名
    typstFamily: safeText(raw.typstFamily, 'Noto Serif CJK SC', 120).replace(/["\\#\[\]]/g, ''),
    cssClass: typeof raw.cssClass === 'string' && SAFE_CSS_CLASS.test(raw.cssClass) ? raw.cssClass : 'font-serif-sc',
    pool: raw.pool === 'body-safe' || raw.pool === 'display-flavor' ? raw.pool : 'user-uploaded',
    note: safeText(raw.note, '仅本机渲染', 60),
    sample: safeText(raw.sample, '本地自定义字体已挂载', 40),
  };
}

/** 供 UI 使用：装饰范围勾选列表的合法值 */
export const VALID_MASTER_CLASSES = MASTER_CLASSES;
