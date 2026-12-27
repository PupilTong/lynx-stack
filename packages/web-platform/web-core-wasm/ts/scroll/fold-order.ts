// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The scroll order of `scroll-coordinator` (`x-foldview-ng`): a drag in the
// slot folds the header first and scrolls the content after it, and the
// other way scrolls the content back first. A browser chains from the inner
// scroller out and keeps one scroller for a whole gesture, so the vertical
// drags and wheel steps in the slot are taken from it and the offsets are
// written here. Horizontal drags stay the browser's.
//
// Ported from `packages/web-platform/web-elements/src/elements/XFoldViewNg/`
// (`XFoldviewSlotNgTouchEventsHandler.ts`, `XFoldviewNg.ts`), and it behaves as
// that does: the offset a drag adds up is not clamped, and a release scrolls on
// by four times the last step, smoothly, except when it closed the header. What
// differs is where it reads the page: the header's scrollable length is the
// coordinator's own scroll range, which the engine lays out as header minus
// toolbar, and the content's scrollers are plain elements, so no shadow tree is
// searched.
//
// The engine sends the pair: the coordinator (the box parent) and its slot,
// when the `scroll-coordinator-slot` / `x-foldview-slot-ng` element gets a
// box and when it goes. The offsets written here fire `scroll` on both
// scrollers, and `scrollers.ts` reports them as any other.
//
// The alternative without a script on the gesture, one outer scroller over
// header and content whose content is moved by a scroll-driven transform,
// needs from the engine the content's length added to the coordinator's
// range, the content box as no scroll container of its own with its offset
// derived from the outer one, and one such length per page of a pager.

const TOUCH = { passive: true } as const;
const TAKEN = { passive: false } as const;

const SCROLLING: ReadonlySet<string> = new Set(['auto', 'scroll', 'hidden']);

export class FoldOrder {
  readonly #coordinator: HTMLElement;
  readonly #slot: HTMLElement;
  readonly #offsets = new Map<Element, number>();
  #coordinatorOffset = 0;
  #x = 0;
  #y = 0;
  #vertical: boolean | undefined;
  #scrolling: Element | undefined;
  #step = 0;

  constructor(coordinator: HTMLElement, slot: HTMLElement) {
    this.#coordinator = coordinator;
    this.#slot = slot;
    slot.addEventListener('touchstart', this.#started, TOUCH);
    slot.addEventListener('touchmove', this.#moved, TAKEN);
    slot.addEventListener('touchend', this.#ended, TOUCH);
    slot.addEventListener('wheel', this.#wheeled, TAKEN);
  }

  dispose(): void {
    this.#slot.removeEventListener('touchstart', this.#started);
    this.#slot.removeEventListener('touchmove', this.#moved);
    this.#slot.removeEventListener('touchend', this.#ended);
    this.#slot.removeEventListener('wheel', this.#wheeled);
  }

  get #headerShows(): boolean {
    const { scrollHeight, clientHeight, scrollTop } = this.#coordinator;
    return scrollHeight - clientHeight - scrollTop >= 1;
  }

  #begin(event: Event, x: number, y: number): void {
    const inSlot = (target: EventTarget): target is Element =>
      target instanceof Element && target !== this.#slot
      && this.#slot.contains(target);
    const root = this.#slot.getRootNode() as Document | ShadowRoot;
    this.#offsets.clear();
    for (
      const element of [
        ...event.composedPath().filter(inSlot),
        ...root.elementsFromPoint(x, y).filter(inSlot),
      ]
    ) {
      if (SCROLLING.has(getComputedStyle(element).overflowY)) {
        this.#offsets.set(element, element.scrollTop);
      }
    }
    this.#coordinatorOffset = this.#coordinator.scrollTop;
  }

  #scrollBy(step: number): void {
    const inner = [...this.#offsets.keys()].find((
      { scrollTop, scrollHeight, clientHeight },
    ) =>
      step < 0
        ? scrollTop !== 0
        : step > 0 && scrollHeight - clientHeight - scrollTop > 1
    );
    if (inner === undefined || (step > 0 && this.#headerShows)) {
      this.#coordinatorOffset += step;
      this.#coordinator.scrollTop = this.#coordinatorOffset;
      this.#scrolling = this.#coordinator;
    } else {
      const offset = this.#offsets.get(inner)! + step;
      this.#offsets.set(inner, offset);
      inner.scrollTop = offset;
      this.#scrolling = inner;
    }
    this.#step = step;
  }

  readonly #started = (event: TouchEvent): void => {
    const touch = event.touches[0]!;
    this.#begin(event, touch.clientX, touch.clientY);
    this.#x = touch.pageX;
    this.#y = touch.pageY;
    this.#vertical = undefined;
    this.#scrolling = undefined;
  };

  readonly #moved = (event: TouchEvent): void => {
    const touch = event.touches[0]!;
    const step = this.#y - touch.pageY;
    this.#vertical ??= Math.abs(step) > Math.abs(this.#x - touch.pageX);
    if (!this.#vertical) return;
    if (event.cancelable) event.preventDefault();
    this.#scrollBy(step);
    this.#x = touch.pageX;
    this.#y = touch.pageY;
  };

  readonly #ended = (): void => {
    this.#vertical = undefined;
    if (
      this.#scrolling === undefined
      || (this.#scrolling === this.#coordinator && !this.#headerShows)
    ) return;
    this.#scrolling.scrollBy({ top: this.#step * 4, behavior: 'smooth' });
  };

  readonly #wheeled = (event: WheelEvent): void => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    this.#begin(event, event.clientX, event.clientY);
    if (event.cancelable) event.preventDefault();
    this.#scrollBy(event.deltaY);
  };
}
