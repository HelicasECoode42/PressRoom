import { useLayoutEffect, useRef, useState } from 'react';
import type { ContentBlock } from '../../core/schema/types';
import { keepParagraphDraft, recoverParagraphDraft } from './paragraphDraft';

export interface EditPosition { chapterId: string; blockId: string; offset: number }

interface Props {
  bookId: string;
  position: EditPosition;
  blocks: ContentBlock[];
  onClose: () => void;
  onCommit: (blocks: ContentBlock[], next: EditPosition | null, continueEditing: boolean) => void;
}

export function ParagraphEditor({ bookId, position, blocks, onClose, onCommit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const index = blocks.findIndex(b => b.id === position.blockId);
  const block = blocks[index];
  const key = JSON.stringify([bookId, position.chapterId, position.blockId]);
  const [draft] = useState(() => recoverParagraphDraft(key, block.raw));
  const [raw, setRaw] = useState(draft ?? block.raw);
  const [notes, setNotes] = useState(block.footnotes ?? {});
  const ids = [...new Set(Array.from(raw.matchAll(/\[\^(\d+)\]/g), m => Number(m[1])))];

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const text = field.current!;
    modal.showModal();
    text.focus();
    text.setSelectionRange(position.offset, position.offset);
    if (position.offset > 0) {
      const full = text.value;
      text.value = full.slice(0, position.offset);
      const top = text.scrollHeight - text.clientHeight / 2;
      text.value = full;
      text.setSelectionRange(position.offset, position.offset);
      text.scrollTop = top;
    }
    return () => modal.close();
  }, [position]);

  function cancel() {
    keepParagraphDraft(key, block.raw, block.raw);
    onClose();
  }

  function format(mark: string) {
    const text = field.current!;
    let { selectionStart: start, selectionEnd: end, value } = text;
    if (start === end) { start = 0; end = value.length; }
    const selected = value.slice(start, end);
    const wrapped = selected.length > mark.length * 2 && selected.startsWith(mark) && selected.endsWith(mark)
      && !(mark === '*' && selected.startsWith('**') && !selected.startsWith('***'));
    const result = wrapped ? selected.slice(mark.length, -mark.length) : mark + selected + mark;
    text.setRangeText(result, start, end, 'select');
    text.focus();
    setRaw(text.value);
    keepParagraphDraft(key, block.raw, text.value);
  }

  function save(action: 'apply' | 'split' | 'join') {
    const { value, selectionStart: start, selectionEnd: end } = field.current!;
    const next = [...blocks];
    let target: EditPosition | null = { ...position, offset: start };
    const footnotes = Object.fromEntries(ids.filter(id => notes[id]?.trim()).map(id => [id, notes[id]]));
    const changed = JSON.stringify(footnotes) !== JSON.stringify(block.footnotes ?? {});
    next[index] = { ...block, raw: value, footnotes };
    // 同章内相同编号共用注释。
    if (changed) for (const [i, other] of blocks.entries()) {
      if (i === index || !other.raw.includes('[^')) continue;
      const copy = { ...other.footnotes };
      for (const id of ids) if (other.raw.includes('[^' + id + ']')) {
        if (footnotes[id]) copy[id] = footnotes[id];
        else delete copy[id];
      }
      next[i] = { ...other, footnotes: copy };
    }
    if (action === 'split') {
      const before = value.slice(0, start);
      const id = 'blk-' + crypto.randomUUID();
      next[index] = /^-{3,}$/.test(before.trim())
        ? { id: block.id, type: 'scene-break', raw: '' } : { ...block, raw: before, footnotes };
      next.splice(index + 1, 0, { id, type: 'paragraph', raw: value.slice(end), footnotes });
      target = { ...position, blockId: id, offset: 0 };
    } else if (action === 'join') {
      const previous = next[index - 1];
      if (previous?.type === 'paragraph') {
        next.splice(index - 1, 2, { ...previous, raw: previous.raw + value, footnotes: { ...previous.footnotes, ...footnotes } });
        target = { ...position, blockId: previous.id, offset: previous.raw.length };
      } else if (previous?.type === 'scene-break') next.splice(index - 1, 1);
      else return;
    } else if (!value.trim()) {
      next.splice(index, 1);
      target = null;
    }
    keepParagraphDraft(key, block.raw, block.raw);
    if (action === 'apply' && !changed && value === block.raw && value.trim()) onClose();
    else onCommit(next, target, action !== 'apply');
  }

  return (
    <dialog ref={dialog} aria-label="编辑完整段落" onCancel={cancel}
      className="m-auto w-[min(92vw,44rem)] rounded-xl p-5 shadow-xl backdrop:bg-black/30">
      <div className="flex items-center justify-between gap-3 mb-3">
        <strong>编辑完整段落</strong>
        <div className="flex flex-wrap gap-3 text-sm">
          {([['加粗','**'],['斜体','*'],['高亮','=='],['删除线','~~']] as const).map(([label, mark]) =>
            <button key={mark} onClick={() => format(mark)}>{label}</button>)}
        </div>
      </div>
      <textarea ref={field} aria-label="段落原文" defaultValue={draft ?? block.raw}
        className="w-full h-[42dvh] resize-y rounded border border-stone-300 p-3 leading-7"
        onInput={e => {
          setRaw(e.currentTarget.value);
          keepParagraphDraft(key, block.raw, e.currentTarget.value);
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          const command = e.metaKey || e.ctrlKey;
          const k = e.key.toLowerCase();
          if (command && (k === 'b' || k === 'i')) {
            e.preventDefault();
            format(k === 'b' ? '**' : '*');
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save(command ? 'apply' : 'split');
          } else if (e.key === 'Backspace' && e.currentTarget.selectionEnd === 0) {
            e.preventDefault();
            save('join');
          }
        }} />
      {ids.map(id => <label key={id} className="flex items-center gap-2 text-sm my-1">
        脚注 {id}
        <input value={notes[id] ?? ''} className="flex-1 min-w-0 border rounded p-1"
          placeholder="输入注释，留空只显示上标"
          onChange={e => setNotes({ ...notes, [id]: e.target.value })} />
      </label>)}
      <p className="my-2 text-xs text-stone-500">未选中文字时格式应用于整段。回车拆段，Shift + 回车换行，段首退格合并。{draft !== undefined && '已恢复草稿。'}</p>
      <div className="flex justify-end gap-4 text-sm">
        <button onClick={cancel}>取消</button>
        <button className="bg-stone-900 text-white rounded px-4 py-2" onClick={() => save('apply')}>应用修改</button>
      </div>
    </dialog>
  );
}
