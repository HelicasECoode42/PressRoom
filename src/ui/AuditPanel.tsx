import { Wand2 } from 'lucide-react';
import type { CleanIssue } from '../core/text/textCleaner';
import type { PrintSpecIssue } from '../core/print/printSpec';

export type LocatedIssue = CleanIssue & {
  chapterId: string;
  chapterTitle: string;
  pageNumber?: number;
  spreadIndex?: number;
  sliceStart: number;
  excerpt: string;
};

interface AuditPanelProps {
  grid: { insideUnsafe: boolean; outsideUnsafe: boolean; lineDenseWarning: boolean; minInsideMm: number; charsPerLine: number };
  insideMm: number;
  hasUnsafeDecor: boolean;
  printIssues?: PrintSpecIssue[];
  locatedIssues: LocatedIssue[];
  auditIssueKey: (issue: LocatedIssue) => string;
  selectedAuditIssue: string | null;
  auditIndex: number;
  batchFixCount: number;
  fixingPunctuation: boolean;
  handleJumpToIssue: (issue: LocatedIssue) => void;
  handleBatchFix: () => Promise<void>;
  handleQuickFixIssue: (issue: LocatedIssue) => void;
  onOpenLayout: () => void;
  onOpenDecoration: () => void;
}

export function AuditPanel({
  grid, insideMm, hasUnsafeDecor, printIssues = [], locatedIssues, auditIssueKey, selectedAuditIssue, auditIndex,
  batchFixCount, fixingPunctuation, handleJumpToIssue, handleBatchFix, handleQuickFixIssue,
  onOpenLayout, onOpenDecoration,
}: AuditPanelProps) {
  return (
    <div className="space-y-2 text-xs overflow-y-auto flex-1">
      {grid.insideUnsafe && (
        <button
          onClick={onOpenLayout}
          className="w-full text-left p-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100/70 text-red-800 transition"
        >
          <div className="font-medium">🔴 订口偏窄易吃字</div>
          <div className="mt-0.5 text-red-700/80">
            当前订口 {insideMm}mm，所选装订建议 ≥ {grid.minInsideMm}mm（点此查看安全线）。
          </div>
        </button>
      )}
      {hasUnsafeDecor && (
        <button
          onClick={onOpenDecoration}
          className="w-full text-left p-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100/70 text-red-800 transition"
        >
          <div className="font-medium">🔴 装饰图贴近裁切边</div>
          <div className="mt-0.5 text-red-700/80">装饰物闯入成品安全区，点击切至调装饰模式微调。</div>
        </button>
      )}
      {printIssues.map((iss) => (
        <button
          key={iss.code}
          onClick={onOpenLayout}
          className={`w-full text-left p-2.5 rounded-lg border transition ${
            iss.severity === 'error'
              ? 'border-red-200 bg-red-50 hover:bg-red-100/70 text-red-800'
              : 'border-amber-200 bg-amber-50 hover:bg-amber-100/70 text-amber-900'
          }`}
        >
          <div className="font-medium">
            {iss.severity === 'error' ? '🔴' : '🟡'} 印厂规则 · {iss.title}
          </div>
          <div className="mt-0.5 opacity-85">{iss.detail}</div>
        </button>
      ))}
      {grid.outsideUnsafe && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">外侧留白偏窄，裁切前请复核。</div>
      )}
      {grid.lineDenseWarning && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
          每行预计约 {grid.charsPerLine} 字，长段落请检查阅读密度。
        </div>
      )}
      {locatedIssues.length > 0 && (
        <div className="space-y-2 px-0.5 text-[11px] text-stone-600">
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={auditIndex <= 0} className="rounded border px-2 py-1 disabled:opacity-40"
              onClick={() => handleJumpToIssue(locatedIssues[auditIndex - 1])}>上一处</button>
            <button disabled={auditIndex >= locatedIssues.length - 1} className="rounded border px-2 py-1 disabled:opacity-40"
              onClick={() => handleJumpToIssue(locatedIssues[auditIndex + 1])}>下一处</button>
            <span>{auditIndex < 0 ? `共 ${locatedIssues.length} 处` : `${auditIndex + 1} / ${locatedIssues.length}`}</span>
          </div>
          {batchFixCount > 0 && (
            <button disabled={fixingPunctuation} onClick={() => void handleBatchFix()}
              className="rounded border border-stone-400 px-2 py-1 disabled:opacity-40">
              批量修复 {batchFixCount} 项格式问题
            </button>
          )}
        </div>
      )}
      {locatedIssues.map((iss) => (
        <div
          key={`${iss.chapterId}-${iss.id}`}
          className={`p-2.5 rounded-lg border transition ${
            iss.severity === 'error'
              ? 'border-red-200 bg-red-50/80 text-red-900'
              : 'border-amber-200 bg-amber-50/80 text-amber-900'
          }`}
        >
          <button
            onClick={() => handleJumpToIssue(iss)}
            aria-current={auditIssueKey(iss) === selectedAuditIssue ? 'true' : undefined}
            className="w-full text-left group"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-medium">
                {iss.severity === 'error' ? '🔴' : '🟡'} 原稿 · {iss.ruleCode}
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/80 text-stone-600 group-hover:bg-stone-900 group-hover:text-white transition">
                {iss.pageNumber ? `定位 p.${iss.pageNumber}` : '点击定位'}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] opacity-85">{iss.message}</div>
            <div className="mt-1.5 px-2 py-1 rounded bg-white/75 text-[11px] text-stone-700 truncate font-serif-sc">
              「{iss.chapterTitle}」{iss.excerpt}
            </div>
          </button>
          {iss.after !== iss.before && (
            <div className="mt-1.5 flex justify-end">
              <button
                onClick={() => handleQuickFixIssue(iss)}
                className="px-2 py-0.5 rounded bg-white border border-amber-300/80 hover:bg-stone-900 hover:text-white hover:border-stone-900 text-[11px] flex items-center gap-1 transition"
              >
                <Wand2 className="w-3 h-3" />
                <span>一键修复</span>
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
