export const EASE_OUT = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const EASE_IO = 'ease-in-out';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
}

export function getMotionDuration(mobileMs: number, trigger: 'pointer' | 'keyboard' = 'pointer'): number {
  if (prefersReducedMotion()) return 150;
  const base = isMobileViewport() ? mobileMs : Math.round(mobileMs * 0.67);
  return trigger === 'keyboard' ? Math.round(base * 0.72) : base;
}

/** 模式 g：共用单一复用胶囊连续过渡（前缘先走、中段拉伸 + 15% 高度压缩、支持中途打断接管） */
export function animateSharedPill(
  groupEl: HTMLElement | null,
  pillEl: HTMLElement | null,
  targetEl: HTMLElement | null,
  prevAnimRef: { current: Animation | null; lastTarget: HTMLElement | null },
  opts: { animate?: boolean; trigger?: 'pointer' | 'keyboard'; mobileMs?: number } = {},
): void {
  const { animate = true, trigger = 'pointer', mobileMs = 400 } = opts;
  if (!groupEl || !pillEl || !targetEl) return;

  const gRect = groupEl.getBoundingClientRect();
  const tRect = targetEl.getBoundingClientRect();
  if (tRect.width === 0 || tRect.height === 0) return;

  if (!animate && targetEl === prevAnimRef.lastTarget && prevAnimRef.current) return;

  const toX = tRect.left - gRect.left;
  const toY = tRect.top - gRect.top;
  const toW = tRect.width;
  const toH = tRect.height;

  const pRect = pillEl.getBoundingClientRect();
  const hasPrev = prevAnimRef.lastTarget !== null && pRect.width > 0;
  const fromX = hasPrev ? pRect.left - gRect.left : toX;
  const fromY = hasPrev ? pRect.top - gRect.top : toY;
  const fromW = hasPrev ? pRect.width : toW;
  const fromH = hasPrev ? pRect.height : toH;

  if (prevAnimRef.current) {
    prevAnimRef.current.cancel();
    prevAnimRef.current = null;
  }

  pillEl.style.width = `${toW}px`;
  pillEl.style.height = `${toH}px`;
  pillEl.style.transform = `translate3d(${toX}px, ${toY}px, 0) scale(1, 1)`;
  pillEl.style.opacity = '1';

  const changed =
    hasPrev &&
    (Math.abs(fromX - toX) > 1 || Math.abs(fromY - toY) > 1 || Math.abs(fromW - toW) > 1);
  prevAnimRef.lastTarget = targetEl;
  if (!animate || !changed) return;

  const duration = getMotionDuration(mobileMs, trigger);
  if (prefersReducedMotion()) {
    prevAnimRef.current = pillEl.animate([{ opacity: 0.45 }, { opacity: 1 }], {
      duration: 150,
      easing: 'ease-out',
    });
    return;
  }

  const sx0 = fromW / toW;
  const sy0 = fromH / toH;
  const cx0 = fromX + (fromW - toW) / 2;
  const cy0 = fromY + (fromH - toH) / 2;
  const sameRow = Math.abs(fromY - toY) < 8;

  if (sameRow) {
    const dist = Math.abs(toX - fromX);
    const midStretchX = Math.min(1.28, 1 + (Math.min(dist, toW * 0.9) / Math.max(toW, 1)) * 0.24);
    const midX = cx0 + (toX - cx0) * 0.54;
    prevAnimRef.current = pillEl.animate(
      [
        { transform: `translate3d(${cx0}px, ${cy0}px, 0) scale(${sx0}, ${sy0})` },
        { transform: `translate3d(${midX}px, ${toY}px, 0) scale(${midStretchX}, 0.85)`, offset: 0.44 },
        { transform: `translate3d(${toX}px, ${toY}px, 0) scale(1, 1)` },
      ],
      { duration, easing: EASE_OUT },
    );
  } else {
    prevAnimRef.current = pillEl.animate(
      [
        { transform: `translate3d(${toX}px, ${toY + (toY > fromY ? -6 : 6)}px, 0) scale(0.92, 0.92)`, opacity: 0.35 },
        { transform: `translate3d(${toX}px, ${toY}px, 0) scale(1, 1)`, opacity: 1 },
      ],
      { duration: Math.round(duration * 0.85), easing: EASE_OUT },
    );
  }
  prevAnimRef.current.onfinish = () => {
    prevAnimRef.current = null;
  };
}
