import type { ReactNode } from 'react';
import type { GridMetrics } from '../../core/grid/gridCalculator';
import type { FrontMatterSlot } from '../../core/grid/pageViews';
import { getVisibleColophonRows } from '../../core/print/colophon';
import type { BookProject, FontDescriptor, PageMasterClass } from '../../core/schema/types';
import { getFontCssClass } from './previewText';
import type { PaginatedChapterStart } from './useBookPagination';

const CN_NUMS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const PT_TO_MM = 0.352778;

export function ptToPx(pt: number, mm: number): number {
  return +(pt * PT_TO_MM * mm).toFixed(2);
}

interface PaddingArgs {
  book: BookProject;
  grid: GridMetrics;
  mm: number;
  isRight: boolean;
  insideBleedMm: number;
  outsideBleedMm: number;
}

export function getPagePadding({
  book,
  grid,
  mm,
  isRight,
  insideBleedMm,
  outsideBleedMm,
}: PaddingArgs) {
  const inner = (insideBleedMm + book.style.margins.insideMm) * mm;
  const outer = (outsideBleedMm + book.style.margins.outsideMm) * mm;
  const mirrored = book.style.margins.mirrorOddEven;
  const left = +(!mirrored || isRight ? inner : outer).toFixed(2);
  const right = +(!mirrored || isRight ? outer : inner).toFixed(2);
  const top = +((grid.bleedMm + book.style.margins.topMm) * mm).toFixed(2);
  const bottom = +((grid.bleedMm + book.style.margins.bottomMm) * mm).toFixed(2);
  return { padding: `${top}px ${right}px ${bottom}px ${left}px` };
}

export function InsideCoverView({ mm }: { mm: number }) {
  return (
    <div
      className="page-inner relative z-10 h-full flex items-center justify-center tracking-[0.25em] text-[#d2cdc4] font-serif-sc select-none"
      style={{ fontSize: `${ptToPx(7.2, mm)}px` }}
    >
      封二
    </div>
  );
}

interface BlankPageProps {
  mm: number;
  label?: string;
  decor?: ReactNode;
  guides?: ReactNode;
}

export function BlankPageView({ mm, label = '留白页', decor, guides }: BlankPageProps) {
  return (
    <>
      <div
        className="page-inner relative z-10 h-full flex items-center justify-center tracking-[0.25em] text-[#bcb7ae] font-serif-sc"
        style={{ fontSize: `${ptToPx(7.6, mm)}px` }}
      >
        {label}
      </div>
      {decor}
      {guides}
    </>
  );
}

interface TitlePageProps extends PaddingArgs {
  allFonts: FontDescriptor[];
  decor?: ReactNode;
  guides?: ReactNode;
}

export function TitlePageView({
  book,
  grid,
  mm,
  isRight,
  insideBleedMm,
  outsideBleedMm,
  allFonts,
  decor,
  guides,
}: TitlePageProps) {
  const r = book.style.roles;
  const tpTitle = (book.style.toc.titlePageTitle?.trim() || book.meta.title || '未命名作品').trim();
  const tpSubtitle = (book.style.toc.titlePageSubtitle?.trim() || '').trim();
  const tpAuthor = !book.meta.hidePersonalByline && book.meta.author?.trim() ? book.meta.author.trim() : '';
  const titleFontCls = getFontCssClass(r.chapterTitle.fontId, allFonts);
  const quoteFontCls = getFontCssClass(r.quote.fontId, allFonts);
  const authorFontCls = getFontCssClass(r.chapterAuthor.fontId, allFonts);
  const titlePx = ptToPx(Math.max(16, Math.round(r.chapterTitle.fontSizePt * 1.45)), mm);
  const subPx = ptToPx(Math.max(8.5, r.quote.fontSizePt), mm);
  const authPx = ptToPx(Math.max(8.5, r.chapterAuthor.fontSizePt), mm);
  const padStyle = getPagePadding({ book, grid, mm, isRight, insideBleedMm, outsideBleedMm });

  return (
    <>
      <div
        className="page-inner relative z-10 h-full flex flex-col items-center justify-center text-center"
        style={padStyle}
      >
        <div className="flex flex-col items-center" style={{ transform: 'translateY(-8%)' }}>
          <div
            className={`${titleFontCls} tracking-[0.14em] leading-snug`}
            style={{
              fontSize: `${titlePx}px`,
              fontWeight: r.chapterTitle.fontWeight,
              color: r.chapterTitle.color,
            }}
          >
            {tpTitle}
          </div>
          {tpSubtitle && (
            <>
              <div
                className="my-3"
                style={{
                  width: `${+(14 * mm).toFixed(2)}px`,
                  height: '0.75px',
                  backgroundColor: book.style.typography.accentColor,
                  opacity: 0.7,
                }}
              />
              <div
                className={`${quoteFontCls} tracking-[0.08em]`}
                style={{ fontSize: `${subPx}px`, color: '#6b655c' }}
              >
                {tpSubtitle}
              </div>
            </>
          )}
          {tpAuthor && (
            <div
              className={`${authorFontCls} tracking-[0.18em]`}
              style={{
                marginTop: `${+(10 * mm).toFixed(2)}px`,
                fontSize: `${authPx}px`,
                color: '#59534b',
              }}
            >
              {tpAuthor}
            </div>
          )}
        </div>
      </div>
      {decor}
      {guides}
    </>
  );
}

interface ColophonPageProps extends PaddingArgs {
  allFonts: FontDescriptor[];
  pageNum: number;
  masterClass?: PageMasterClass;
  decor?: ReactNode;
  guides?: ReactNode;
}

export function ColophonPageView({
  book,
  grid,
  mm,
  isRight,
  insideBleedMm,
  outsideBleedMm,
  allFonts,
  decor,
  guides,
}: ColophonPageProps) {
  const colophon = book.colophon;
  if (!colophon) return null;
  const rows = getVisibleColophonRows(colophon);
  const r = book.style.roles;
  const padStyle = getPagePadding({ book, grid, mm, isRight, insideBleedMm, outsideBleedMm });
  const textFontClass = getFontCssClass(r.quote.fontId, allFonts);
  const headingFontClass = getFontCssClass(r.chapterTitle.fontId, allFonts);
  const basePt = colophon.fontSizePt ?? Math.max(8, r.quote.fontSizePt);
  const rowPx = ptToPx(basePt, mm);
  const titlePx = ptToPx(Math.max(10.5, basePt * 1.35), mm);
  const subPx = ptToPx(Math.max(6.8, basePt * 0.78), mm);
  const noticePx = ptToPx(Math.max(6.8, basePt * 0.84), mm);
  const accent = book.style.typography.accentColor;

  const isMinimal = colophon.layout === 'minimal';
  const isSidebar = colophon.layout === 'sidebar';
  const vAlign = colophon.verticalAlign ?? 'center';
  const justifyClass =
    vAlign === 'top' ? 'justify-start' : vAlign === 'bottom' ? 'justify-end' : 'justify-center';

  return (
    <>
      <div
        className={`page-inner relative z-10 h-full flex flex-col ${justifyClass} ${isMinimal ? 'items-center' : ''}`}
        style={{ ...padStyle, color: r.body.color }}
      >
        <div
          className={isMinimal ? 'w-[82%] max-w-full' : 'w-full'}
          style={{
            paddingTop: vAlign === 'top' ? `${+(8 * mm).toFixed(1)}px` : undefined,
            paddingBottom: vAlign === 'bottom' ? `${+(6 * mm).toFixed(1)}px` : undefined,
          }}
        >
          {(colophon.heading || colophon.subtitle) && (
            <div className={isMinimal ? 'mb-5 text-center' : 'mb-4'}>
              {colophon.subtitle && (
                <div
                  className="font-en-serif tracking-[0.26em] uppercase opacity-65"
                  style={{ fontSize: `${subPx}px`, color: accent }}
                >
                  {colophon.subtitle}
                </div>
              )}
              {colophon.heading && (
                <div
                  className={`${headingFontClass} font-semibold tracking-[0.12em] mt-0.5`}
                  style={{ fontSize: `${titlePx}px`, color: r.chapterTitle.color }}
                >
                  {colophon.heading}
                </div>
              )}
            </div>
          )}

          {rows.length > 0 && (
            <div
              className={textFontClass}
              style={{
                fontSize: `${rowPx}px`,
                lineHeight: 1.85,
                color: r.quote.color,
                paddingLeft: isSidebar ? `${+(3.5 * mm).toFixed(1)}px` : undefined,
                borderLeft: isSidebar ? `1.5px solid ${accent}` : undefined,
                display: 'grid',
                gridTemplateColumns: 'auto minmax(0, 1fr)',
                columnGap: `${+(4.5 * mm).toFixed(1)}px`,
                rowGap: `${+(1.2 * mm).toFixed(1)}px`,
              }}
            >
              {rows.map((row, i) => (
                <div key={i} className="contents">
                  <span className="whitespace-nowrap opacity-80">
                    {isSidebar ? row.label : `${row.label}：`}
                  </span>
                  <span className="min-w-0 break-words">{row.value}</span>
                </div>
              ))}
            </div>
          )}

          {colophon.notice && (
            <div
              className={`${textFontClass} opacity-75`}
              style={{
                marginTop: `${+(6 * mm).toFixed(1)}px`,
                paddingTop: colophon.layout === 'ruled' ? `${+(4 * mm).toFixed(1)}px` : undefined,
                borderTop: colophon.layout === 'ruled' ? `0.6px solid ${accent}88` : undefined,
                fontSize: `${noticePx}px`,
                lineHeight: 1.65,
                textAlign: isMinimal ? 'center' : 'left',
                whiteSpace: 'pre-wrap',
              }}
            >
              {colophon.notice}
            </div>
          )}
        </div>
      </div>
      {decor}
      {guides}
    </>
  );
}

interface TocPageProps extends PaddingArgs {
  allFonts: FontDescriptor[];
  chapterStarts: PaginatedChapterStart[];
  decor?: ReactNode;
  guides?: ReactNode;
}

export function TocPageView({
  book,
  grid,
  mm,
  isRight,
  insideBleedMm,
  outsideBleedMm,
  allFonts,
  chapterStarts,
  decor,
  guides,
}: TocPageProps) {
  const fItem = +(3.4 * mm).toFixed(2);
  const fTiny = +(2.6 * mm).toFixed(2);
  const padStyle = getPagePadding({ book, grid, mm, isRight, insideBleedMm, outsideBleedMm });
  const titleFontClass = getFontCssClass(book.style.roles.chapterTitle.fontId, allFonts);
  const visibleChapters = chapterStarts.filter((c) => !c.hideInToc);

  return (
    <>
      <div className="page-inner relative z-10 h-full" style={padStyle}>
        {book.style.toc.style === 'modern-serif' ? (
          <div className="h-full flex flex-col justify-between py-2">
            <div>
              <div
                className="font-en-serif italic leading-none tracking-tight"
                style={{ fontSize: `${(11.2 * mm).toFixed(1)}px`, color: book.style.typography.accentColor }}
              >
                {book.style.toc.title}
              </div>
              <div className="flex items-center gap-2 mt-2.5 mb-8">
                <span className="w-1.5 h-1.5 rounded-full border" style={{ borderColor: book.style.typography.accentColor }} />
                <div className="flex-1 border-b border-dashed" style={{ borderColor: book.style.typography.accentColor }} />
                <span className="font-en-serif tracking-[0.22em] text-[#888]" style={{ fontSize: `${fTiny}px` }}>
                  {book.style.toc.subtitle}
                </span>
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: book.style.typography.accentColor }} />
              </div>
              <div className="space-y-3 font-serif-sc text-[#222]" style={{ fontSize: `${fItem}px` }}>
                {visibleChapters.map((c, idx) => (
                  <div key={c.chapterId} className="flex justify-between gap-2">
                    <span>
                      {!book.meta.hideChapterNumber && (
                        <span className="font-en-serif mr-2.5 inline-block w-4" style={{ color: book.style.typography.accentColor }}>
                          {c.number || idx + 1}
                        </span>
                      )}
                      {c.title}
                      {book.isAnthology && c.author && <span className="text-[#888] ml-2 text-[0.82em]">· {c.author}</span>}
                    </span>
                    <span className="font-en-serif text-[#777]">{String(c.pageNumber).padStart(2, '0')}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="font-en-serif tracking-[0.2em] text-[#999] uppercase" style={{ fontSize: `${fTiny}px` }}>
              {book.meta.title}
            </div>
          </div>
        ) : (
          <div className="h-full flex flex-col justify-between py-2">
            <div>
              <div className="text-center mb-8 mt-2">
                <div
                  className={`${titleFontClass} tracking-[0.45em]`}
                  style={{ fontSize: `${(5.0 * mm).toFixed(1)}px`, color: book.style.typography.accentColor, fontWeight: 600 }}
                >
                  {book.style.toc.title}
                </div>
                <div className="font-en-serif tracking-[0.28em] text-[#999] mt-1" style={{ fontSize: `${fTiny}px` }}>
                  {book.style.toc.subtitle}
                </div>
              </div>
              <div className="space-y-3 font-serif-sc text-[#222]" style={{ fontSize: `${fItem}px` }}>
                {visibleChapters.map((c, idx) => (
                  <div key={c.chapterId} className="flex items-baseline gap-2">
                    <span>
                      {!book.meta.hideChapterNumber ? `${CN_NUMS[idx + 1] ?? idx + 1}　` : ''}{c.title}
                      {book.isAnthology && c.author && <span className="text-[#888] ml-1.5 text-[0.82em]">({c.author})</span>}
                    </span>
                    <span className="flex-1 border-b border-dotted border-[#ccc]" />
                    <span className="font-mono text-[#777]" style={{ fontSize: `${fTiny}px` }}>
                      {c.pageNumber}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="text-center text-[#aaa] font-serif-sc" style={{ fontSize: `${fTiny}px` }}>
              页码随正文增删自动重算
            </div>
          </div>
        )}
      </div>
      {decor}
      {guides}
    </>
  );
}

interface FrontMatterSlotViewProps extends PaddingArgs {
  slot: FrontMatterSlot;
  allFonts: FontDescriptor[];
  chapterStarts: PaginatedChapterStart[];
  decor?: ReactNode;
  guides?: ReactNode;
}

export function FrontMatterSlotView({
  slot,
  book,
  grid,
  mm,
  isRight,
  insideBleedMm,
  outsideBleedMm,
  allFonts,
  chapterStarts,
  decor,
  guides,
}: FrontMatterSlotViewProps) {
  switch (slot.kind) {
    case 'title':
      return (
        <TitlePageView
          book={book}
          grid={grid}
          mm={mm}
          isRight={isRight}
          insideBleedMm={insideBleedMm}
          outsideBleedMm={outsideBleedMm}
          allFonts={allFonts}
          decor={decor}
          guides={guides}
        />
      );
    case 'toc':
      return (
        <TocPageView
          book={book}
          grid={grid}
          mm={mm}
          isRight={isRight}
          insideBleedMm={insideBleedMm}
          outsideBleedMm={outsideBleedMm}
          allFonts={allFonts}
          chapterStarts={chapterStarts}
          decor={decor}
          guides={guides}
        />
      );
    case 'colophon':
      return (
        <ColophonPageView
          book={book}
          grid={grid}
          mm={mm}
          isRight={isRight}
          insideBleedMm={insideBleedMm}
          outsideBleedMm={outsideBleedMm}
          allFonts={allFonts}
          pageNum={slot.pageNumber}
          masterClass="front-toc"
          decor={decor}
          guides={guides}
        />
      );
    case 'title-verso':
    case 'toc-verso':
      return <BlankPageView mm={mm} decor={decor} guides={guides} />;
  }
}
