import { useState } from 'react';
import { BookOpen, ChevronDown, Pencil, Settings2 } from 'lucide-react';
import { buildFrontMatterSlots, pageViews } from '../core/grid/pageViews';
import { describeColophonPlacement } from '../core/print/colophon';
import type { BookProject, BookStyle } from '../core/schema/types';

interface Props {
  book: BookProject;
  spread: number;
  singlePage: boolean;
  isFold: boolean;
  onGoSpread: (spread: number, trigger?: 'pointer' | 'keyboard') => void;
  onUpdateToc: (patch: Partial<BookStyle['toc']>) => void;
  onOpenColophon: () => void;
  onOpenCoverPreview?: () => void;
}

/**
 * 统一的「书前页」与「封面」导航区：
 * - 勾选框 = 这本书是否启用该页
 * - 点击名称 = 跳转预览该页（高亮表示当前选中）
 * - 子设置（背面留白 / 主副标题）紧贴所属项并缩进展开，层级清晰
 */
export function FrontMatterPanel({
  book,
  spread,
  singlePage,
  isFold,
  onGoSpread,
  onUpdateToc,
  onOpenColophon,
  onOpenCoverPreview,
}: Props) {
  const [titleExpanded, setTitleExpanded] = useState(false);

  if (isFold) return null;

  const toc = book.style.toc;
  const views = pageViews(toc, 1, singlePage, book.colophon);
  const slots = buildFrontMatterSlots(toc, book.colophon, isFold);
  const titleSlot = slots.find((s) => s.kind === 'title');
  const titleVersoSlot = slots.find((s) => s.kind === 'title-verso');
  const tocSlot = slots.find((s) => s.kind === 'toc');
  const tocVersoSlot = slots.find((s) => s.kind === 'toc-verso');
  const colophonSlot = slots.find((s) => s.kind === 'colophon');

  const isViewing = (pageNumber?: number) =>
    pageNumber !== undefined && spread === views.viewForPage(pageNumber);

  const jumpTo = (pageNumber?: number) => {
    if (pageNumber === undefined) return;
    onGoSpread(views.viewForPage(pageNumber), 'pointer');
  };

  return (
    <div className="space-y-2">
      {/* 层级 1：书前页结构（勾选=启用，点击行=预览跳转） */}
      <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
        <div className="px-2.5 py-1.5 bg-stone-50/80 border-b border-stone-100 flex items-center justify-between">
          <span className="text-[11px] font-medium text-stone-700">书前页</span>
          <span className="text-[10px] font-mono text-stone-400">
            {slots.length > 0 ? `共 ${slots.length}P` : '未启用'}
          </span>
        </div>

        <div className="divide-y divide-stone-100 text-[11px]">
          {/* 1. 前置扉页 / 书名标题页 */}
          <div>
            <div
              className={`px-2 py-1.5 flex items-center gap-1.5 transition ${
                isViewing(titleSlot?.pageNumber) ? 'bg-amber-50/70' : 'hover:bg-stone-50'
              }`}
            >
              <input
                type="checkbox"
                aria-label="启用扉页 / 书名标题页"
                checked={toc.titlePageEnabled === true}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  onUpdateToc({
                    titlePageEnabled: enabled,
                    ...(enabled && toc.titlePageVersoBlank === undefined
                      ? { titlePageVersoBlank: true }
                      : {}),
                  });
                  if (enabled) {
                    setTitleExpanded(true);
                    onGoSpread(0, 'pointer');
                  } else {
                    setTitleExpanded(false);
                  }
                }}
                className="accent-stone-900 shrink-0 cursor-pointer"
              />
              <button
                type="button"
                disabled={!titleSlot}
                onClick={() => jumpTo(titleSlot?.pageNumber)}
                className={`flex-1 min-w-0 text-left truncate ${
                  titleSlot ? 'text-stone-800 font-medium' : 'text-stone-400 cursor-default'
                }`}
              >
                扉页 / 书名标题页
              </button>
              {titleSlot && (
                <>
                  <span className="font-mono text-[10px] text-stone-400 shrink-0">
                    p.{titleSlot.pageNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTitleExpanded((v) => !v)}
                    title={titleExpanded ? '收起扉页设置' : '修改扉页内容与留白'}
                    className={`p-0.5 rounded shrink-0 transition ${
                      titleExpanded
                        ? 'text-stone-900 bg-stone-200/80'
                        : 'text-stone-400 hover:text-stone-800 hover:bg-stone-100'
                    }`}
                  >
                    {titleExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <Pencil className="w-3.5 h-3.5" />
                    )}
                  </button>
                </>
              )}
            </div>
            {titleSlot && titleExpanded && (
              <div className="pl-7 pr-2.5 pb-2 pt-1 space-y-1.5 bg-stone-50/40">
                <label className="flex items-center justify-between text-[10px] text-stone-600 cursor-pointer">
                  <span>
                    背面留白
                    {titleVersoSlot && (
                      <span className="ml-1 font-mono text-stone-400">p.{titleVersoSlot.pageNumber}</span>
                    )}
                  </span>
                  <input
                    type="checkbox"
                    checked={toc.titlePageVersoBlank !== false}
                    onChange={(e) => onUpdateToc({ titlePageVersoBlank: e.target.checked })}
                    className="accent-stone-900"
                  />
                </label>
                <input
                  type="text"
                  value={toc.titlePageTitle ?? ''}
                  placeholder={`主标题（默认：${book.meta.title || '未命名作品'}）`}
                  onChange={(e) => onUpdateToc({ titlePageTitle: e.target.value })}
                  className="w-full px-2 py-1 rounded border border-stone-200 bg-white text-[10px]"
                />
                <input
                  type="text"
                  value={toc.titlePageSubtitle ?? ''}
                  placeholder="副标题 / 题词（可选）"
                  onChange={(e) => onUpdateToc({ titlePageSubtitle: e.target.value })}
                  className="w-full px-2 py-1 rounded border border-stone-200 bg-white text-[10px]"
                />
              </div>
            )}
          </div>

          {/* 2. 目录页 */}
          <div>
            <div
              className={`px-2 py-1.5 flex items-center gap-1.5 transition ${
                isViewing(tocSlot?.pageNumber) ? 'bg-sky-50/70' : 'hover:bg-stone-50'
              }`}
            >
              <input
                type="checkbox"
                aria-label="启用目录页"
                checked={toc.enabled}
                onChange={(e) => onUpdateToc({ enabled: e.target.checked })}
                className="accent-stone-900 shrink-0 cursor-pointer"
              />
              <button
                type="button"
                disabled={!tocSlot}
                onClick={() => jumpTo(tocSlot?.pageNumber)}
                className={`flex-1 min-w-0 text-left truncate ${
                  tocSlot ? 'text-stone-800 font-medium' : 'text-stone-400 cursor-default'
                }`}
              >
                目录页
              </button>
              {tocSlot && (
                <span className="font-mono text-[10px] text-stone-400 shrink-0">
                  p.{tocSlot.pageNumber}
                </span>
              )}
            </div>
            {tocSlot && (
              <div className="pl-7 pr-2.5 pb-1.5 flex items-center justify-between text-[10px] text-stone-500">
                {colophonSlot ? (
                  <>
                    <span className="text-stone-400">目录背面已放「刊本信息」</span>
                    <button
                      type="button"
                      onClick={() => jumpTo(colophonSlot.pageNumber)}
                      className="font-mono text-stone-400 hover:text-stone-700"
                    >
                      p.{colophonSlot.pageNumber}
                    </button>
                  </>
                ) : (
                  <>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={toc.versoBlank}
                        onChange={(e) => onUpdateToc({ versoBlank: e.target.checked })}
                        className="accent-stone-900"
                      />
                      <span>目录背面留白</span>
                    </label>
                    {tocVersoSlot && (
                      <button
                        type="button"
                        onClick={() => jumpTo(tocVersoSlot.pageNumber)}
                        className="font-mono text-stone-400 hover:text-stone-700"
                      >
                        p.{tocVersoSlot.pageNumber}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* 3. 刊本信息 / Staff 页 */}
          <div
            className={`px-2 py-1.5 flex items-center gap-1.5 transition ${
              isViewing(colophonSlot?.pageNumber) ? 'bg-emerald-50/70' : 'hover:bg-stone-50'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ml-0.5 mr-0.5 shrink-0 ${
                book.colophon?.enabled ? 'bg-emerald-500' : 'bg-stone-300'
              }`}
            />
            <button
              type="button"
              onClick={() => (colophonSlot ? jumpTo(colophonSlot.pageNumber) : onOpenColophon())}
              className={`flex-1 min-w-0 text-left truncate ${
                book.colophon?.enabled ? 'text-stone-800 font-medium' : 'text-stone-500'
              }`}
            >
              刊本信息 / Staff 页
            </button>
            {colophonSlot ? (
              <span className="font-mono text-[10px] text-stone-400 shrink-0">
                p.{colophonSlot.pageNumber}
              </span>
            ) : (
              <span className="text-[10px] text-stone-400 shrink-0">
                {describeColophonPlacement(toc, book.colophon, isFold)}
              </span>
            )}
            <button
              type="button"
              onClick={onOpenColophon}
              title="配置刊本信息 / Staff 页"
              className="p-0.5 rounded text-stone-400 hover:text-stone-800 hover:bg-stone-100 shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 层级 2：封面工具（与书前内页明确分离） */}
      {onOpenCoverPreview && (
        <button
          type="button"
          onClick={onOpenCoverPreview}
          className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 flex items-center justify-between transition text-[11px] text-stone-700"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <BookOpen className="w-3.5 h-3.5 text-stone-500" />
            封面裁切 &amp; 三视图
          </span>
          <span className="text-[10px] text-stone-400">打开 →</span>
        </button>
      )}
    </div>
  );
}
