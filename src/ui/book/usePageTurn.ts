import { useLayoutEffect, useRef, type RefObject } from 'react';
import { EASE_OUT, getMotionDuration, prefersReducedMotion } from '../motion';

export interface PageTurnSignal {
  trigger: 'pointer' | 'keyboard';
  seq: number;
}

interface SpreadFrame {
  view: number;
  style: object;
  singlePage: boolean;
  left: string;
  right: string;
}

function makeOverlay(className: string, html: string, page: HTMLElement) {
  const overlay = document.createElement('div');
  overlay.className = className;
  overlay.inert = true;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = html;
  overlay.style.background = getComputedStyle(page).backgroundColor;
  Object.assign(overlay.style, {
    left: `${page.offsetLeft}px`,
    top: `${page.offsetTop}px`,
    width: `${page.offsetWidth}px`,
    height: `${page.offsetHeight}px`,
  });
  return overlay;
}

function turnLeaf(
  container: HTMLElement,
  outgoing: HTMLElement,
  receiving: HTMLElement,
  outgoingHtml: string,
  receivingHtml: string,
  backHtml: string,
  forward: boolean,
  trigger: PageTurnSignal['trigger'],
) {
  const cover = makeOverlay('page-turn-cover', receivingHtml, receiving);
  const leaf = makeOverlay('page-turn-leaf', '', outgoing);
  leaf.style.background = 'transparent';
  leaf.dataset.direction = forward ? 'forward' : 'backward';
  const front = document.createElement('div');
  front.className = 'page-turn-face';
  front.innerHTML = outgoingHtml;
  const back = document.createElement('div');
  back.className = 'page-turn-face page-turn-face-back';
  back.innerHTML = backHtml;
  front.style.backgroundColor = back.style.backgroundColor = cover.style.backgroundColor;
  leaf.append(front, back);
  container.append(cover, leaf);

  const direction = forward ? -1 : 1;
  const duration = getMotionDuration(520, trigger);
  const animation = leaf.animate([
    { transform: 'rotateY(0deg)' },
    { transform: `rotateY(${direction * 92}deg)`, offset: 0.46 },
    { transform: `rotateY(${direction * 180}deg)` },
  ], { duration, easing: 'cubic-bezier(.42, 0, .24, 1)' });
  const settle = cover.animate([{ opacity: 1 }, { opacity: 1, offset: 0.48 }, { opacity: 0, offset: 0.82 }, { opacity: 0 }], { duration });
  const cleanUp = () => {
    cover.remove();
    leaf.remove();
    settle.cancel();
  };
  animation.onfinish = cleanUp;
  return () => { animation.cancel(); cleanUp(); };
}

export function usePageTurn(
  refs: {
    container: RefObject<HTMLDivElement | null>;
    left: RefObject<HTMLDivElement | null>;
    right: RefObject<HTMLDivElement | null>;
  },
  signal: PageTurnSignal,
  view: number,
  style: object,
  singlePage: boolean,
) {
  const frameRef = useRef<SpreadFrame | null>(null);
  const sequenceRef = useRef(0);
  const cancelRef = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => cancelRef.current?.(), []);
  useLayoutEffect(() => {
    const container = refs.container.current;
    const left = refs.left.current;
    const right = refs.right.current;
    const previous = frameRef.current;
    const horizontalSpread = left && right && left.offsetWidth > 0 && left.offsetTop === right.offsetTop
      && left.offsetLeft < right.offsetLeft;
    const reduced = prefersReducedMotion();
    const snapshot = horizontalSpread && !reduced;
    const frame = { view, style, singlePage, left: snapshot ? left.innerHTML : '', right: snapshot ? right.innerHTML : '' };
    frameRef.current = frame;
    const sameLayout = previous?.style === style && previous.singlePage === singlePage;
    if (signal.seq === sequenceRef.current) {
      if (!sameLayout || previous?.view !== view) cancelRef.current?.();
      return;
    }
    sequenceRef.current = signal.seq;
    cancelRef.current?.();
    if (!container || !previous || previous.view === view || !sameLayout) return;

    const forward = view > previous.view;
    if (snapshot && previous.right && previous.left && Math.abs(view - previous.view) === 1) {
      cancelRef.current = forward
        ? turnLeaf(container, right, left, previous.right, previous.left, frame.left, true, signal.trigger)
        : turnLeaf(container, left, right, previous.left, previous.right, frame.right, false, signal.trigger);
      return;
    }
    const distance = reduced ? 0 : forward ? 10 : -10;
    const animation = container.animate([
      { opacity: 0.65, transform: `translateX(${distance}px)` },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: reduced ? 150 : getMotionDuration(260, signal.trigger), easing: EASE_OUT });
    cancelRef.current = () => animation.cancel();
  });
}
