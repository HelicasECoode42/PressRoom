import type { ChapterMeta } from '../core/schema/types';

export function ChapterDetails({ chapter, anthology, onUpdate }: {
  chapter: ChapterMeta;
  anthology: boolean;
  onUpdate: (patch: Partial<ChapterMeta>) => void;
}) {
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-2.5">
      <label className="block">
        <span className="mb-1 block font-medium text-stone-700">章节类型</span>
        <select
          value={chapter.kind}
          onChange={(event) => onUpdate({ kind: event.target.value as ChapterMeta['kind'] })}
          className="w-full rounded border border-stone-200 bg-white px-2 py-1"
        >
          <option value="preface">前言</option>
          <option value="chapter">正文</option>
          <option value="interlude">间章</option>
          <option value="afterword">后记</option>
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block font-medium text-stone-700">当前章编号（留空则不显示）</span>
        <input
          key={`${chapter.id}:${chapter.number ?? ''}`}
          defaultValue={chapter.number ?? ''}
          placeholder="如 第一章 / 01，留空隐藏"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const number = event.currentTarget.value.trim();
            if (number !== (chapter.number ?? '')) onUpdate({ number: number || undefined });
          }}
          className="w-full rounded border border-stone-200 bg-white px-2 py-1"
        />
      </label>
      <label className="block">
        <span className="mb-1 block font-medium text-stone-700">当前章标题</span>
        <input
          key={chapter.title}
          defaultValue={chapter.title}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const title = event.currentTarget.value.trim();
            event.currentTarget.value = title || chapter.title;
            if (title && title !== chapter.title) onUpdate({ title });
          }}
          className="w-full rounded border border-stone-200 bg-white px-2 py-1"
        />
      </label>
      {anthology && (
        <label className="block">
          <span className="mb-1 block font-medium text-stone-700">当前章作者</span>
          <input
            value={chapter.author ?? ''}
            placeholder="未设置署名"
            onChange={(event) => onUpdate({ author: event.target.value })}
            className="w-full rounded border border-stone-200 bg-white px-2 py-1"
          />
        </label>
      )}
    </div>
  );
}
