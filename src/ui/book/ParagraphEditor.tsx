import { useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import type { ContentBlock } from '../../core/schema/types';
import { keepParagraphDraft, recoverParagraphDraft } from './paragraphDraft';
import { renderInlineSliceToFragment, type InlineRenderStyle } from './inlineDom';

export interface EditPosition {
  chapterId: string;
  blockId: string;
  offset: number;
  preferPreviousSlice?: boolean;
}
export type FormatSelection = (mark: string) => void;

export function placeCaretAtOffset(el: HTMLElement, targetOffset: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const clamped = Math.max(0, targetOffset);
  if (el.firstChild && el.firstChild.nodeType === Node.TEXT_NODE) {
    const len = el.firstChild.textContent?.length ?? 0;
    sel.collapse(el.firstChild, Math.min(clamped, len));
    return;
  }
  if (!el.firstChild) {
    sel.collapse(el, 0);
    return;
  }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let remaining = clamped;
  let lastNode: Node | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const len = node.textContent?.length ?? 0;
    if (remaining <= len) {
      sel.collapse(node, remaining);
      return;
    }
    remaining -= len;
    lastNode = node;
  }
  if (lastNode) {
    sel.collapse(lastNode, lastNode.textContent?.length ?? 0);
  } else {
    sel.collapse(el, 0);
  }
}

export function getLocalSelectionOffsets(el: HTMLElement): [number, number] | null {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return null;
  const range = sel.getRangeAt(0);
  const prefix = range.cloneRange();
  prefix.selectNodeContents(el);
  prefix.setEnd(range.startContainer, range.startOffset);
  const from = prefix.toString().length;
  return [from, from + range.toString().length];
}

export function wrapWithMarkdown(raw: string, from: number, to: number, mark: string): { nextRaw: string; nextFrom: number; nextTo: number } {
  const selected = raw.slice(from, to);
  const wrapped =
    selected.length > mark.length * 2 &&
    selected.startsWith(mark) &&
    selected.endsWith(mark) &&
    !(mark === '*' && selected.startsWith('**') && !selected.startsWith('***'));
  const result = wrapped ? selected.slice(mark.length, -mark.length) : mark + selected + mark;
  return {
    nextRaw: raw.slice(0, from) + result + raw.slice(to),
    nextFrom: from,
    nextTo: from + result.length,
  };
}

interface Props {
  bookId: string;
  chapterId: string;
  blocks: ContentBlock[];
  block: ContentBlock;
  raw: string;
  start: number;
  end: number;
  renderOpts: InlineRenderStyle;
  editable: boolean;
  isWholeSelected: boolean;
  className: string;
  style: CSSProperties;
  formatRef: RefObject<FormatSelection | null>;
  transferringFocusRef: RefObject<boolean>;
  onLiveDraft: (draft: { chapterId: string; blockId: string; raw: string } | null, caret?: EditPosition) => void;
  onSelectWholeParagraph: (target: { chapterId: string; blockId: string } | null) => void;
  onNavigateSlice: (pos: EditPosition) => void;
  onCommit: (blocks: ContentBlock[], next?: EditPosition) => void;
  onFormatExternal: (mark: string) => void;
}

// The browser owns the focused text node for the active page slice.
// Edits reflow live across page boundaries via liveDraft while keeping
// selection, Backspace, Arrow navigation and formatting anchored to raw offsets.
export function ParagraphEditor({
  bookId,
  chapterId,
  blocks,
  block,
  raw,
  start,
  end,
  renderOpts,
  editable,
  isWholeSelected,
  className,
  style,
  formatRef,
  transferringFocusRef,
  onLiveDraft,
  onSelectWholeParagraph,
  onNavigateSlice,
  onCommit,
  onFormatExternal,
}: Props) {
  const ref = useRef<HTMLParagraphElement>(null);
  const editing = useRef(false);
  const composing = useRef(false);
  const reflowTimer = useRef<number | null>(null);
  const key = JSON.stringify([bookId, chapterId, block.id]);
  const storedRaw = block.raw;
  const fragment = raw.slice(start, end);
  const isCrossPage = start > 0 || end < raw.length;

  useEffect(() => {
    return () => {
      if (reflowTimer.current !== null) window.clearTimeout(reflowTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!editing.current) {
      el.replaceChildren(renderInlineSliceToFragment(raw, start, end, renderOpts));
    } else if (!composing.current) {
      if (el.textContent !== fragment || el.childElementCount > 0) {
        el.textContent = fragment;
      }
    }
  }, [raw, start, end, renderOpts, editable, fragment]);

  function clearTimer() {
    if (reflowTimer.current !== null) {
      window.clearTimeout(reflowTimer.current);
      reflowTimer.current = null;
    }
  }

  function currentRaw() {
    const el = ref.current;
    if (!el) return raw;
    // Normalize trailing newline quirks in plaintext-only contentEditable
    const text = el.textContent ?? '';
    return raw.slice(0, start) + text + raw.slice(end);
  }

  function rawSelection(): [number, number] {
    if (isWholeSelected) return [0, currentRaw().length];
    const el = ref.current;
    if (!el) return [start, start];
    const local = getLocalSelectionOffsets(el);
    if (!local) return [start, start];
    return [start + local[0], start + local[1]];
  }

  function finish(restoreHtml = true) {
    clearTimer();
    const el = ref.current;
    editing.current = false;
    composing.current = false;
    formatRef.current = null;
    keepParagraphDraft(key, storedRaw, storedRaw);
    if (el && restoreHtml) {
      el.replaceChildren(renderInlineSliceToFragment(raw, start, end, renderOpts));
    }
  }

  function scheduleLiveReflow(nextRaw: string) {
    clearTimer();
    reflowTimer.current = window.setTimeout(() => {
      reflowTimer.current = null;
      if (!editing.current || composing.current) return;
      const [from] = rawSelection();
      onLiveDraft({ chapterId, blockId: block.id, raw: nextRaw }, { chapterId, blockId: block.id, offset: from });
    }, 120);
  }

  function commit(nextRaw: string, action: 'save' | 'split' | 'join' = 'save', explicitTarget?: EditPosition) {
    clearTimer();
    const next = [...blocks];
    const i = next.findIndex((b) => b.id === block.id);
    if (i < 0) return;
    const [from, to] = rawSelection();
    let target: EditPosition | undefined = explicitTarget;
    next[i] = { ...block, raw: nextRaw };
    if (action === 'split') {
      const before = nextRaw.slice(0, from);
      const id = 'blk-' + crypto.randomUUID();
      next[i] = /^-{3,}$/.test(before.trim())
        ? { id: block.id, type: 'scene-break', raw: '' }
        : { ...block, raw: before };
      next.splice(i + 1, 0, { ...block, id, raw: nextRaw.slice(to) });
      target = { chapterId, blockId: id, offset: 0 };
    } else if (action === 'join') {
      const prev = next[i - 1];
      if (prev?.type === 'paragraph') {
        next.splice(i - 1, 2, { ...prev, raw: prev.raw + nextRaw, footnotes: { ...prev.footnotes, ...block.footnotes } });
        target = { chapterId, blockId: prev.id, offset: prev.raw.length };
      } else if (prev?.type === 'scene-break') {
        next.splice(i - 1, 1);
        target = { chapterId, blockId: block.id, offset: 0 };
      } else return;
    } else if (!nextRaw.trim()) {
      next.splice(i, 1);
    }
    finish(action === 'save' && !explicitTarget);
    onSelectWholeParagraph(null);
    onLiveDraft(null);
    if (action !== 'save' || nextRaw !== storedRaw) {
      onCommit(next, target);
    }
  }

  function format(mark: string) {
    const full = currentRaw();
    let [from, to] = rawSelection();
    if (from === to) {
      from = 0;
      to = full.length;
    }
    if (!to) return;
    const { nextRaw, nextTo } = wrapWithMarkdown(full, from, to, mark);
    commit(nextRaw, 'save', { chapterId, blockId: block.id, offset: nextTo });
  }

  return (
    <p
      ref={ref}
      data-bid={block.id}
      data-chapter-id={chapterId}
      data-slice-start={start}
      data-slice-end={end}
      contentEditable={editable ? 'plaintext-only' : false}
      suppressContentEditableWarning
      className={`${className}${isWholeSelected ? ' bg-sky-100/80 ring-1 ring-sky-400/70 rounded-[2px]' : ''}`}
      style={style}
      onMouseDown={() => {
        if (isWholeSelected) onSelectWholeParagraph(null);
      }}
      onFocus={(e) => {
        if (!editable) return;
        const el = e.currentTarget;
        const clickedLocal = getLocalSelectionOffsets(el);
        editing.current = true;
        formatRef.current = format;
        const draft = recoverParagraphDraft(key, storedRaw);
        const suffix = raw.slice(end);
        const text =
          draft && draft !== raw && draft.startsWith(raw.slice(0, start)) && draft.endsWith(suffix)
            ? draft.slice(start, draft.length - suffix.length)
            : fragment;
        if (el.textContent !== text || el.childElementCount > 0) {
          el.textContent = text;
          if (clickedLocal && !transferringFocusRef.current) {
            placeCaretAtOffset(el, Math.min(text.length, clickedLocal[0]));
          }
        }
      }}
      onCompositionStart={() => {
        composing.current = true;
        clearTimer();
      }}
      onCompositionEnd={() => {
        composing.current = false;
        const nextRaw = currentRaw();
        keepParagraphDraft(key, storedRaw, nextRaw);
        scheduleLiveReflow(nextRaw);
      }}
      onInput={() => {
        if (isWholeSelected) onSelectWholeParagraph(null);
        const nextRaw = currentRaw();
        keepParagraphDraft(key, storedRaw, nextRaw);
        if (!composing.current) {
          scheduleLiveReflow(nextRaw);
        }
      }}
      onBlur={() => {
        if (transferringFocusRef.current) {
          clearTimer();
          editing.current = false;
          if (ref.current) {
            ref.current.replaceChildren(renderInlineSliceToFragment(raw, start, end, renderOpts));
          }
          return;
        }
        if (editing.current) {
          commit(currentRaw());
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || composing.current) return;
        const cmd = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();

        // Whole-paragraph selection on cross-page paragraphs
        if (cmd && k === 'a' && isCrossPage) {
          e.preventDefault();
          onSelectWholeParagraph({ chapterId, blockId: block.id });
          return;
        }

        if (isWholeSelected && (e.key === 'Backspace' || e.key === 'Delete')) {
          e.preventDefault();
          commit('');
          return;
        }

        if (cmd && (k === 'b' || k === 'i')) {
          e.preventDefault();
          onFormatExternal(k === 'b' ? '**' : '*');
          return;
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          onSelectWholeParagraph(null);
          onLiveDraft(null);
          finish(true);
          ref.current?.blur();
          return;
        }

        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          commit(currentRaw(), cmd ? 'save' : 'split');
          return;
        }

        const [from, to] = rawSelection();
        const collapsed = from === to;

        if (e.key === 'Backspace' && collapsed) {
          if (from === 0) {
            e.preventDefault();
            commit(currentRaw(), 'join');
            return;
          }
          // At the very start of a continuation slice: seamlessly delete the last char of the previous page slice!
          if (start > 0 && from === start) {
            e.preventDefault();
            clearTimer();
            const full = currentRaw();
            const nextRaw = full.slice(0, start - 1) + full.slice(start);
            keepParagraphDraft(key, storedRaw, nextRaw);
            onLiveDraft(
              { chapterId, blockId: block.id, raw: nextRaw },
              { chapterId, blockId: block.id, offset: start - 1, preferPreviousSlice: true },
            );
            return;
          }
        }

        // Cross-page arrow navigation across slices of the same paragraph
        if (collapsed && e.key === 'ArrowLeft' && start > 0 && from === start) {
          e.preventDefault();
          onNavigateSlice({ chapterId, blockId: block.id, offset: start, preferPreviousSlice: true });
          return;
        }
        if (collapsed && e.key === 'ArrowRight' && end < raw.length && to === end) {
          e.preventDefault();
          onNavigateSlice({ chapterId, blockId: block.id, offset: end });
          return;
        }

        if (isWholeSelected && !cmd && e.key.length === 1) {
          onSelectWholeParagraph(null);
        }
      }}
    />
  );
}
