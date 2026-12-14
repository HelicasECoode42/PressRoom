import { useLayoutEffect, useRef, useState } from 'react';
import { GripVertical, ImagePlus, Plus, Trash2 } from 'lucide-react';
import type { BookProject, ChapterMeta, ContentBlock, PageMasterClass } from '../core/schema/types';
import type { PaginationInfo } from './book/useBookPagination';
import { ChapterDetails } from './ChapterDetails';
import { EASE_IO, getMotionDuration, prefersReducedMotion } from './motion';

interface Props {
  book: BookProject;
  activeChapter: ChapterMeta | null;
  activeChapterId: string | null;
  blocksMap: Record<string, ContentBlock[]>;
  chapterStarts: PaginationInfo['chapterStarts'];
  blockLocations: PaginationInfo['blockLocations'];
  decorUploadUrls: Record<string, string>;
  wordCounts: { total: number; byChapter: Map<string, number> };
  spread: number;
  isFold: boolean;
  pageMasterMeta: Record<PageMasterClass, { label: string; dotClass: string }>;
  getLinkedMasterClasses: (ch: ChapterMeta, layers: BookProject['decorLayers']) => PageMasterClass[];
  onGoSpread: (spread: number, trigger?: 'pointer' | 'keyboard') => void;
  onSelectChapter: (chapterId: string) => void;
  onReorderChapters: (fromIdx: number, toIdx: number) => void;
  onAddChapter: () => void;
  onRequestDeleteChapter: (target: { id: string; title: string }) => void;
  onUpdateChapterMeta: (chapterId: string, patch: Partial<ChapterMeta>) => void;
  onOpenIllustration: (target: { chapterId: string; blockId?: string }, anchorRect?: DOMRect | null) => void;
  onRemoveIllustration: (chapterId: string, blockId: string) => void;
  onToggleToc: (enabled: boolean) => void;
  onOpenColophon: () => void;
}

export function ChapterListPanel({
  book,
  activeChapter,
  activeChapterId,
  blocksMap,
  chapterStarts,
  blockLocations,
  decorUploadUrls,
  wordCounts,
  spread,
  isFold,
  pageMasterMeta,
  getLinkedMasterClasses,
  onGoSpread,
  onSelectChapter,
  onReorderChapters,
  onAddChapter,
  onRequestDeleteChapter,
  onUpdateChapterMeta,
  onOpenIllustration,
  onRemoveIllustration,
  onToggleToc,
  onOpenColophon,
}: Props) {
  const [dragChapterIdx, setDragChapterIdx] = useState<number | null>(null);
  const [dropChapterIdx, setDropChapterIdx] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const prevTopsRef = useRef<Map<string, number>>(new Map());

  // 模式 h：章节增删与排序时的 FLIP 平滑重排
  useLayoutEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-chapter-row]'));
    const nextTops = new Map<string, number>();
    const dur = getMotionDuration(260, 'pointer');

    for (const row of rows) {
      const id = row.dataset.chapterRow!;
      const top = row.getBoundingClientRect().top;
      nextTops.set(id, top);
      const oldTop = prevTopsRef.current.get(id);
      if (!prefersReducedMotion()) {
        if (oldTop !== undefined) {
          const dy = oldTop - top;
          if (Math.abs(dy) > 1 && Math.abs(dy) < 400) {
            row.animate(
              [{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
              { duration: dur, easing: EASE_IO },
            );
          }
        } else if (prevTopsRef.current.size > 0) {
          row.animate(
            [
              { opacity: 0, transform: 'translate3d(0, -6px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: dur, easing: EASE_IO },
          );
        }
      }
    }
    prevTopsRef.current = nextTops;
  }, [book.chapterOrder]);

  return (
    <>
      <div className="text-[11px] text-stone-400 px-1">按住左侧手柄可拖动章节顺序，支持随时删除或新建</div>

      {!isFold && (book.style.toc.enabled ? (
        <div
          className={`group rounded-md flex items-center gap-1 pr-1 transition ${
            spread === 0 ? 'bg-stone-100 font-medium' : 'hover:bg-stone-50 text-stone-600'
          }`}
        >
          <button
            onClick={() => onGoSpread(0, 'pointer')}
            className="flex-1 min-w-0 text-left px-2.5 py-2 flex items-center justify-between"
          >
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-500" />
              {book.style.toc.versoBlank ? '目录与留白页' : '目录页'}
            </span>
            <span className="font-mono text-[11px] text-stone-400">{book.style.toc.versoBlank ? 'p.1–2' : 'p.1'}</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleToc(false)}
            title="隐藏目录页（可随时恢复）"
            className="p-1 rounded text-stone-300 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <label className="flex items-center justify-between px-2.5 py-1.5 rounded-md border border-dashed border-stone-200 text-stone-500 hover:text-stone-800 hover:bg-stone-50 cursor-pointer transition">
          <span>目录页已隐藏</span>
          <span className="flex items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={false}
              onChange={(e) => onToggleToc(e.target.checked)}
              className="accent-stone-900"
            />
            保留目录页
          </span>
        </label>
      ))}

      {!isFold && (
        <button
          type="button"
          onClick={onOpenColophon}
          className="w-full text-left px-2.5 py-1.5 rounded-md border border-stone-200 bg-stone-50/70 hover:bg-stone-100 flex items-center justify-between transition text-[11px]"
        >
          <span className="flex items-center gap-1.5 text-stone-700 font-medium">
            <span
              className={`w-2 h-2 rounded-full ${
                book.colophon?.enabled ? 'bg-emerald-500' : 'bg-stone-300'
              }`}
            />
            刊本信息 / Staff 页
          </span>
          <span className="text-[10px] text-stone-500">
            {book.colophon?.enabled
              ? book.colophon.placement === 'back-matter'
                ? '书末版权页'
                : book.style.toc.enabled && book.style.toc.versoBlank
                  ? '目录背面'
                  : '正文前页'
              : '未启用'}
          </span>
        </button>
      )}

      <div ref={listRef} className="space-y-1">
        {book.chapterOrder.map((chId, chIdx) => {
          const ch = book.chapters[chId];
          if (!ch) return null;
          const startInfo = chapterStarts.find((s) => s.chapterId === chId);
          const pageNum = startInfo?.pageNumber;
          const targetSpread = startInfo?.spreadIndex ?? 0;
          const linked = getLinkedMasterClasses(ch, book.decorLayers);
          const isDropTarget = dropChapterIdx === chIdx && dragChapterIdx !== null && dragChapterIdx !== chIdx;

          return (
            <div
              key={chId}
              data-chapter-row={chId}
              draggable
              onDragStart={() => setDragChapterIdx(chIdx)}
              onDragOver={(e) => {
                e.preventDefault();
                if (dropChapterIdx !== chIdx) setDropChapterIdx(chIdx);
              }}
              onDragLeave={() => {
                if (dropChapterIdx === chIdx) setDropChapterIdx(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragChapterIdx !== null && dragChapterIdx !== chIdx) {
                  onReorderChapters(dragChapterIdx, chIdx);
                }
                setDragChapterIdx(null);
                setDropChapterIdx(null);
              }}
              onDragEnd={() => {
                setDragChapterIdx(null);
                setDropChapterIdx(null);
              }}
              className={`group rounded-md flex items-center gap-1 pr-1.5 transition border ${
                isDropTarget
                  ? 'border-stone-900 bg-stone-100'
                  : spread === targetSpread
                    ? 'border-transparent bg-stone-100 font-medium'
                    : 'border-transparent hover:bg-stone-50 text-stone-600'
              }`}
            >
              <span
                title="按住拖动排序"
                className="pl-1.5 py-2 text-stone-300 group-hover:text-stone-500 cursor-grab active:cursor-grabbing shrink-0"
              >
                <GripVertical className="w-3.5 h-3.5" />
              </span>
              <button
                onClick={() => {
                  onSelectChapter(chId);
                  onGoSpread(targetSpread, 'pointer');
                }}
                className="flex-1 min-w-0 text-left py-2 flex items-center justify-between gap-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate">
                    {ch.number ? <span className="text-stone-400 mr-1 text-[10px]">{ch.number}</span> : null}
                    {ch.title.replace(/\s*\n+\s*/g, ' ')}
                    {ch.hideTitle && <span className="ml-1 text-[9px] text-stone-400">(隐题)</span>}
                  </div>
                  {book.isAnthology && ch.author && (
                    <div className="text-[10px] text-stone-500">文 / {ch.author}</div>
                  )}
                  <div className="text-[10px] text-stone-500">
                    {wordCounts.byChapter.get(chId)?.toLocaleString('zh-CN')} 字
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {linked.map((mc) => (
                    <span
                      key={mc}
                      title={`已启用装饰：${pageMasterMeta[mc].label}`}
                      className={`w-2 h-2 rounded-full ${pageMasterMeta[mc].dotClass}`}
                    />
                  ))}
                  <span className="font-mono text-[11px] text-stone-400">p.{pageNum ?? '…'}</span>
                </div>
              </button>
              {book.chapterOrder.length > 1 && (
                <button
                  onClick={() => onRequestDeleteChapter({ id: chId, title: ch.title })}
                  title="删除此章节"
                  className="p-1 rounded text-stone-300 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <button
          onClick={onAddChapter}
          className="py-1.5 rounded-md border border-dashed border-stone-300 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center gap-1 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>新建章节</span>
        </button>
        <button
          onClick={(e) => {
            const targetCh = activeChapterId || book.chapterOrder[0];
            if (targetCh) onOpenIllustration({ chapterId: targetCh }, e.currentTarget.getBoundingClientRect());
          }}
          title="在当前章节插入轻小说式独立插图页或文内插图"
          className="py-1.5 rounded-md border border-dashed border-stone-300 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center gap-1 transition"
        >
          <ImagePlus className="w-3.5 h-3.5" />
          <span>插入插图页</span>
        </button>
      </div>

      {activeChapter && (
        <ChapterDetails
          key={activeChapter.id}
          chapter={activeChapter}
          anthology={book.isAnthology}
          onUpdate={(patch) => onUpdateChapterMeta(activeChapter.id, patch)}
        />
      )}

      {activeChapter && (() => {
        const chBlocks = blocksMap[activeChapter.id] ?? [];
        const chImages = chBlocks.filter((b) => b.type === 'image');
        if (chImages.length === 0) return null;
        return (
          <div className="mt-2 rounded-lg border border-stone-200 bg-stone-50 p-2 space-y-1.5">
            <div className="text-[11px] font-medium text-stone-700">
              本章插图 ({chImages.length})
            </div>
            {chImages.map((imgBlk, i) => {
              const loc = blockLocations[imgBlk.id]?.[0];
              const thumb = imgBlk.assetId ? decorUploadUrls[imgBlk.assetId] : undefined;
              return (
                <div
                  key={imgBlk.id}
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded bg-white border border-stone-200 text-[11px]"
                >
                  {thumb ? (
                    <img src={thumb} alt="" className="w-6 h-6 rounded object-cover shrink-0 border border-stone-200" />
                  ) : (
                    <span className="w-6 h-6 rounded bg-stone-100 flex items-center justify-center text-[10px] text-stone-400 shrink-0">图</span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (loc) onGoSpread(loc.spreadIndex, 'pointer');
                    }}
                    className="flex-1 min-w-0 text-left hover:text-stone-900"
                    title="跳转到此插图所在页"
                  >
                    <div className="truncate font-medium text-stone-700">
                      {imgBlk.caption || `插图 ${i + 1}`}
                    </div>
                    <div className="text-[10px] text-stone-400 truncate">
                      {imgBlk.fullPage ? '独立页' : '文内'}
                      {loc ? ` · p.${loc.pageNumber}` : ''}
                      {imgBlk.artist ? ` · ${imgBlk.artist}` : ''}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => onOpenIllustration({ chapterId: activeChapter.id, blockId: imgBlk.id }, e.currentTarget.getBoundingClientRect())}
                    className="px-1.5 py-0.5 rounded border border-stone-200 text-[10px] text-stone-600 hover:bg-stone-100 shrink-0"
                  >
                    改
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveIllustration(activeChapter.id, imgBlk.id)}
                    title="移除插图"
                    className="p-0.5 rounded text-stone-400 hover:text-red-600 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        );
      })()}
    </>
  );
}
