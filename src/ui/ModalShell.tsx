import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EASE_OUT, getMotionDuration, prefersReducedMotion } from './motion';

export interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  variant?: 'modal' | 'drawer-left';
  anchorRect?: DOMRect | null;
  zIndexClass?: string;
  backdropClassName?: string;
  panelClassName: string;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ModalShell({
  open,
  onClose,
  ariaLabel,
  variant = 'modal',
  anchorRect = null,
  zIndexClass = 'z-50',
  backdropClassName = 'bg-black/30 backdrop-blur-[1px]',
  panelClassName,
  children,
}: ModalShellProps) {
  const [rendered, setRendered] = useState(open);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const panelAnimRef = useRef<Animation | null>(null);
  const backdropAnimRef = useRef<Animation | null>(null);

  if (open && !rendered) {
    setRendered(true);
  }

  // Remember the element that opened the modal so focus returns cleanly on close.
  useEffect(() => {
    if (open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
  }, [open]);

  // Continuous enter & exit transitions using WAAPI transforms only (no layout thrashing).
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!rendered || !panel || !backdrop) return;

    panelAnimRef.current?.cancel();
    backdropAnimRef.current?.cancel();

    const reduced = prefersReducedMotion();
    const duration = getMotionDuration(variant === 'drawer-left' ? 380 : 420, 'pointer');

    const computeModalFlipFrom = (): Keyframe => {
      if (reduced) return { opacity: 0 };
      if (variant === 'drawer-left') {
        return { transform: 'translate3d(-100%, 0, 0)', opacity: 0.96 };
      }
      if (anchorRect && anchorRect.width > 0 && anchorRect.height > 0) {
        const rect = panel.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const dx = anchorRect.left + anchorRect.width / 2 - (rect.left + rect.width / 2);
          const dy = anchorRect.top + anchorRect.height / 2 - (rect.top + rect.height / 2);
          const sx = Math.max(0.35, Math.min(1, anchorRect.width / rect.width));
          const sy = Math.max(0.35, Math.min(1, anchorRect.height / rect.height));
          return {
            transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`,
            opacity: 0.2,
          };
        }
      }
      return { transform: 'translate3d(0, 12px, 0) scale(0.95)', opacity: 0 };
    };

    if (open) {
      const fromFrame = computeModalFlipFrom();
      const toFrame: Keyframe = reduced
        ? { opacity: 1 }
        : { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1 };

      backdropAnimRef.current = backdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: Math.round(duration * 0.8),
        easing: 'ease-out',
      });
      panelAnimRef.current = panel.animate([fromFrame, toFrame], {
        duration,
        easing: EASE_OUT,
      });

      // Move focus into dialog for keyboard & screen-reader users
      const focusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (focusable ?? panel).focus({ preventScroll: true });
    } else {
      const toFrame = computeModalFlipFrom();
      const fromFrame: Keyframe = reduced
        ? { opacity: 1 }
        : { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1 };

      const exitDuration = Math.round(duration * 0.78);
      backdropAnimRef.current = backdrop.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: exitDuration,
        easing: 'ease-in',
        fill: 'forwards',
      });
      const anim = panel.animate([fromFrame, toFrame], {
        duration: exitDuration,
        easing: EASE_OUT,
        fill: 'forwards',
      });
      panelAnimRef.current = anim;
      anim.onfinish = () => {
        setRendered(false);
        openerRef.current?.focus({ preventScroll: true });
      };
    }

    return () => {
      panelAnimRef.current?.cancel();
      backdropAnimRef.current?.cancel();
    };
  }, [open, rendered, variant, anchorRect]);

  // Escape to close + Tab focus trap
  useEffect(() => {
    if (!open || !rendered) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab') {
        const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (nodes.length === 0) {
          e.preventDefault();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, rendered, onClose]);

  if (!rendered) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex ${variant === 'drawer-left' ? '' : 'items-center justify-center p-4'}`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        ref={backdropRef}
        className={`fixed inset-0 ${backdropClassName}`}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative z-10 outline-none ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
}
