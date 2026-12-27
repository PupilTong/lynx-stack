// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `overscroll-behavior: circular` on a scroll container the browser scrolls.
//
// The engine lays the items out once, over one period (`wrap_period`), and
// its offsets are in `[0, period)`. The browser needs room to scroll past
// both ends, so the container gets an invisible box ROOM px longer than
// that on each side; the engine's offset 0 is at `#origin` in it. Each item
// stands in the copy of the period nearest the middle of the scrollport,
// moved there by a margin: the engine gives an absolutely placed box none,
// and unlike a transform a margin moves what snapping and a view timeline
// read. The items are placed again at every `scroll`, and once the scroller
// rests the offset and the items go back by whole periods together, in one
// task, so nothing shown moves.
//
// The offset is not written while the browser scrolls: Chrome goes on with
// a fling after such a write, but Safari on iOS is not known to. ROOM is
// what that costs, and it costs no memory: a fling ends inside it.
//
// An item stands in one place at a time. Where the period exceeds the
// scrollport by less than an item's length, the far side of the seam stays
// empty for a while.

export interface CircularAxis {
  horizontal: boolean;
  period: number;
}

interface Offset {
  left: number;
  top: number;
}

const ROOM = 100_000;

export class CircularTrack {
  readonly horizontal: boolean;
  readonly period: number;
  readonly #scroller: HTMLElement;
  readonly #room: HTMLElement;
  readonly #origin: number;
  #items: { element: HTMLElement; middle: number; margin: number }[] = [];

  constructor(scroller: HTMLElement, { horizontal, period }: CircularAxis) {
    this.horizontal = horizontal;
    this.period = period;
    this.#scroller = scroller;
    // The browser rounds offsets to device pixels, so the origin is one where it can be.
    const near = Array.from(
      { length: 10 },
      (_, more) => Math.ceil(ROOM / period) + more,
    );
    const off = (periods: number): number =>
      Math.abs(periods * period - Math.round(periods * period));
    const before = near.reduce((
      best,
      next,
    ) => (off(next) < off(best) - 1e-3 ? next : best));
    this.#origin = before * period;
    this.#room = scroller.ownerDocument.createElement('div');
    const length = `${String((2 * before + 1) * period)}px`;
    this.#room.style.cssText =
      `position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;${
        horizontal ? `height:1px;width:${length}` : `width:1px;height:${length}`
      }`;
    scroller.append(this.#room);
    this.read();
  }

  dispose(): void {
    this.#room.remove();
    for (const { element } of this.#items) {
      element.style.removeProperty(this.#margin);
    }
  }

  /** Reads the items and their places, which a flush can have changed. */
  read(): void {
    const margins = new Map(
      this.#items.map(({ element, margin }) => [element, margin]),
    );
    this.#items = [];
    for (const element of this.#scroller.children) {
      if (!(element instanceof HTMLElement) || element === this.#room) continue;
      const margin = margins.get(element) ?? 0;
      margins.delete(element);
      const middle = this.horizontal
        ? element.offsetLeft + element.offsetWidth / 2
        : element.offsetTop + element.offsetHeight / 2;
      this.#items.push({ element, middle: middle - margin, margin });
    }
    // What left the scroller is placed by the engine alone again.
    for (const element of margins.keys()) {
      element.style.removeProperty(this.#margin);
    }
  }

  place(at: Offset): void {
    const port = this.horizontal
      ? this.#scroller.clientWidth
      : this.#scroller.clientHeight;
    const middle = at[this.#side] + port / 2;
    for (const item of this.#items) {
      const margin = Math.round((middle - item.middle) / this.period)
        * this.period;
      if (margin === item.margin) continue;
      item.margin = margin;
      item.element.style.setProperty(this.#margin, `${String(margin)}px`);
    }
  }

  /** The engine's offset for the browser's. */
  wrap(at: Offset): Offset {
    const beyond = (at[this.#side] - this.#origin) % this.period;
    return { ...at, [this.#side]: beyond < 0 ? beyond + this.period : beyond };
  }

  /** The browser's offset for the engine's `offset`: in the first copy, or in the one nearest to the browser's `from`. */
  raw(offset: Offset, from?: Offset): Offset {
    const base = this.home(offset[this.#side] + this.#origin);
    const copy = from === undefined
      ? 0
      : Math.round((from[this.#side] - base) / this.period);
    return {
      left: offset.left,
      top: offset.top,
      [this.#side]: base + copy * this.period,
    };
  }

  /** `at` along the axis, moved into the first copy by whole periods. */
  home(at: number): number {
    return this.#origin + this.wrap({ left: at, top: at })[this.#side];
  }

  /** Whether `at` is outside the first copy. */
  away(at: Offset): boolean {
    return this.home(at[this.#side]) !== at[this.#side];
  }

  get #side(): 'left' | 'top' {
    return this.horizontal ? 'left' : 'top';
  }

  get #margin(): 'margin-left' | 'margin-top' {
    return this.horizontal ? 'margin-left' : 'margin-top';
  }
}
