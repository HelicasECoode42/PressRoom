import { useEffect, useRef } from 'react';

interface Props {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** 需要输入指定文字才能确认（用于"彻底删除"这类不可逆操作） */
  requireText?: string;
  typedText?: string;
  onTypedTextChange?: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 统一的确认弹层：默认焦点在"取消"上，Esc 关闭，点击遮罩等同取消。
 * 目的是让删除、替换这类不可逆动作必须先经过一次明确确认。
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  requireText,
  typedText = '',
  onTypedTextChange,
  onConfirm,
  onCancel,
}: Props) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const cancelAction = useRef(onCancel);
  cancelAction.current = onCancel;
  const blocked = !!requireText && typedText.trim() !== requireText;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelAction.current();
      }
      if (event.key === 'Tab') {
        const controls = panelRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
        if (!controls?.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-black/35" onClick={onCancel} />
      <div ref={panelRef} className="relative z-10 w-full max-w-sm bg-white rounded-xl border border-stone-200 shadow-2xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
        <p className="text-xs text-stone-600 leading-relaxed whitespace-pre-line">{message}</p>
        {requireText && (
          <div className="space-y-1">
            <div className="text-[11px] text-stone-500">
              请输入「{requireText}」以确认这是一次不可恢复的操作
            </div>
            <input
              type="text"
              aria-label="输入确认文字"
              value={typedText}
              onChange={(event) => onTypedTextChange?.(event.target.value)}
              className="w-full px-2.5 py-1.5 rounded border border-stone-300 text-xs"
            />
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            ref={cancelRef}
            onClick={onCancel}
            className="px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-100 text-xs"
          >
            {cancelLabel}
          </button>
          <button
            onClick={onConfirm}
            disabled={blocked}
            className={`px-3 py-1.5 rounded-md text-white text-xs font-medium disabled:opacity-40 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-stone-900 hover:bg-stone-800'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
