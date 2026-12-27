// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The scroll containers of one view: the browser scrolls each `div` the engine
// gave a scrolling `overflow`, and the engine's scroll requests, auto-scrolls
// and anchor shifts (`Document`'s `driven_scrollers`, `scroll_request`,
// `pending_auto_scroll`, `scroll_anchor_shift`) are carried out on it.
//
// The contract. Numbers are CSS px in the engine's coordinates. In a flush,
// engine to main thread:
//   shift(id, left, top)   `scroll_anchor_shift`, the whole sum, when it
//                          changed. FIRST in the flush, before any op that
//                          moves a box: the offset it corrects is read here.
//   track(id, element, start)
//                          the node became a scroll container, with the
//                          engine's `scroll_offset` and anchor sum.
//                          Before the ops below for the same node
//   moving(element)        before `element` moves in the DOM, which sets the
//                          offset of every scroller in it back to 0: each is
//                          put back where it was
//   untrack(id)            it is one no longer, or was destroyed
//   circular(id, wrap)     `ScrollBox::wrap_period` changed
//   request(id, request)   `scroll_request`, once per serial
//   autoScroll(id, run)    `pending_auto_scroll`, once per serial; rate in
//                          px per second, 0 stops
//   afterFlush()           last, with every box in place
// Main thread to engine, at most once a frame, one message for the view:
// `ScrollReport[]`, each the arguments of `Components::adopt_scroll`. A
// request or auto-scroll is reported handled when it starts, and a scroller
// tells nothing while nothing about it changed.
//
// - The corrected offset is the one read before the flush plus the shift,
//   not the current one plus it: where the content shrank past the offset
//   the browser clamped by itself, and the engine counted that clamp in the
//   sum. The browser's own `overflow-anchor` must be `none` on these boxes.
// - Chrome fires `scrollend` for an instant write even in the middle of a
//   fling, which goes on. So an end within SETTLE_MS of a write of this
//   module counts only when no `scroll` follows for as long. The same wait
//   stands in for `scrollend` where the browser has none; where it has, a
//   scroll with no end (a layout's clamp) rests after BACKSTOP_MS.
// - An instant write during a smooth scroll ends it, so a correction starts
//   the rest of it again, towards the shifted target.
// - A request that continues another is dropped once the user moved the
//   scroller, which the report's `takenOver` tells the engine. A smooth one
//   takes the scroll over from the browser, at the speed it has
//   (`drive.ts`), because the browser would start it from rest.
// - A browser does not say where a fling lands; `reach` estimates it.
// - An instant request does not stop a fling, as `scrollTo` in a browser
//   does not.

import type { ScrollReport } from '../runtime/protocol.ts';
import { CircularTrack, type CircularAxis } from './circular.ts';
import { Drive } from './drive.ts';

export interface ScrollRequest {
  serial: number;
  left: number;
  top: number;
  smooth: boolean;
  /** Not carried out while a finger is on the scroller (`scroll_to_yielding`). */
  yieldsToPointer: boolean;
  /** The request this one gives a new target (`reaim_scroll`), or 0. */
  continues: number;
}

export interface AutoScrollRequest {
  serial: number;
  rate: number;
  horizontal: boolean;
  stopAtEdge: boolean;
}

/** Where the engine has a scroller, and the anchor sum already in that offset. */
export interface ScrollStart {
  left: number;
  top: number;
  shiftLeft: number;
  shiftTop: number;
}

interface Offset {
  left: number;
  top: number;
}

const SETTLE_MS = 100;
const BACKSTOP_MS = 500;

/** The time a browser's fling would need at its present speed for the rest of its way, roughly. */
const FLING_REACH_SECONDS = 0.2;

const ZERO: Offset = { left: 0, top: 0 };

const clamp = (value: number, max: number): number =>
  Math.min(Math.max(value, 0), Math.max(max, 0));

const sameReport = (a: ScrollReport, b: ScrollReport): boolean =>
  (Object.keys(a) as (keyof ScrollReport)[]).every((key) => a[key] === b[key]);

class Scroller {
  readonly #id: number;
  readonly #element: HTMLElement;
  readonly #changed: () => void;
  readonly #fingers = new Set<number>();
  #circular: CircularTrack | undefined;
  #wrap: CircularAxis | undefined;
  #shift = ZERO;
  #owedShift: { sum: Offset; before: Offset } | undefined;
  #start: Offset | undefined;
  #request: ScrollRequest | undefined;
  #serial = 0;
  #takenOver = 0;
  #glide: Offset | undefined;
  #drive: { left: Drive; top: Drive; since: number } | undefined;
  #auto:
    | (AutoScrollRequest & { since: number | undefined; exact: number })
    | undefined;
  #autoMoves = false;
  #snapType: string | undefined;
  /** The offset of this module's latest write, whose `scroll` is no motion. */
  #written: Offset | undefined;
  #wroteAt = Number.NEGATIVE_INFINITY;
  #moving = false;
  #dragged = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #seen: { at: number; offset: Offset; speed: Offset } | undefined;
  #sent: ScrollReport | undefined;

  constructor(id: number, element: HTMLElement, changed: () => void) {
    this.#id = id;
    this.#element = element;
    this.#changed = changed;
    element.addEventListener('scroll', this.#scrolled, { passive: true });
    element.addEventListener('scrollend', this.#ended, { passive: true });
    element.addEventListener('touchstart', this.#touched, { passive: true });
    element.addEventListener('wheel', this.#wheeled, { passive: true });
  }

  dispose(): void {
    this.#element.removeEventListener('scroll', this.#scrolled);
    this.#element.removeEventListener('scrollend', this.#ended);
    this.#element.removeEventListener('touchstart', this.#touched);
    this.#element.removeEventListener('wheel', this.#wheeled);
    clearTimeout(this.#timer);
    this.#endAutoScroll();
    this.#endDrive();
    this.#circular?.dispose();
  }

  get running(): boolean {
    return this.#auto !== undefined || this.#drive !== undefined;
  }

  shift(sum: Offset): void {
    this.#owedShift = { sum, before: this.#owedShift?.before ?? this.#live() };
  }

  start({ left, top, shiftLeft, shiftTop }: ScrollStart): void {
    this.#start = { left, top };
    this.#shift = { left: shiftLeft, top: shiftTop };
    this.#owedShift = undefined;
  }

  /** The element is about to lose its offset: keep it until the flush is done. */
  moving(): void {
    const live = this.#live();
    this.#start ??= this.#circular?.wrap(live) ?? live;
  }

  get element(): HTMLElement {
    return this.#element;
  }

  request(request: ScrollRequest): void {
    this.#request = request;
  }

  circular(wrap: CircularAxis | undefined): void {
    this.#wrap = wrap;
  }

  autoScroll(run: AutoScrollRequest): void {
    this.#endAutoScroll();
    this.#serial = Math.max(this.#serial, run.serial);
    if (run.rate !== 0) {
      this.#auto = { ...run, since: undefined, exact: Number.NaN };
      this.#suspendSnap();
    }
    this.#changed();
  }

  afterFlush(): void {
    const start = this.#start;
    this.#start = undefined;
    if (start !== undefined) {
      const { left, top } = this.#live();
      if (start.left !== left || start.top !== top) {
        this.#write(this.#circular?.raw(start) ?? start);
      }
    }
    this.#layCircular();
    const owed = this.#owedShift;
    this.#owedShift = undefined;
    if (owed !== undefined) this.#correct(owed.sum, owed.before);
    const request = this.#request;
    this.#request = undefined;
    if (request !== undefined) this.#perform(request);
  }

  step(now: number): void {
    this.#stepDrive(now);
    const run = this.#auto;
    if (run === undefined) return;
    const element = this.#element;
    const side = run.horizontal ? 'left' : 'top';
    const live = this.#live();
    const max = run.horizontal
      ? element.scrollWidth - element.clientWidth
      : element.scrollHeight - element.clientHeight;
    const wraps = this.#circular !== undefined
      && this.#wrap?.horizontal === run.horizontal;
    const room = wraps
      ? Number.POSITIVE_INFINITY
      : run.rate > 0
      ? max - live[side]
      : live[side];
    const waits = this.#fingers.size > 0 || this.#moving;
    const moved = this.#autoMoves;
    this.#autoMoves = !waits && room >= 1 / devicePixelRatio;
    if (!this.#autoMoves) {
      run.since = undefined;
      if (!waits && run.stopAtEdge) this.#endAutoScroll();
      if (moved) this.#changed();
      return;
    }
    const travel = (Math.abs(run.rate) * (now - (run.since ?? now))) / 1000;
    run.since ??= now;
    if (travel < 1 / devicePixelRatio) return;
    run.since = now;
    // The browser rounds an offset to device pixels; the remainder is kept.
    const from = Math.abs(run.exact - live[side]) < 1 ? run.exact : live[side];
    run.exact = from + Math.min(travel, room) * Math.sign(run.rate);
    if (wraps) run.exact = this.#circular!.home(run.exact);
    this.#write({ ...live, [side]: run.exact });
    this.#changed();
  }

  /** What to tell the engine, or `undefined` when it was told already. */
  report(now: number): ScrollReport | undefined {
    const live = this.#live();
    const offset = this.#circular?.wrap(live) ?? live;
    const reach = this.#reach(live, now);
    this.#see(live, now);
    const report: ScrollReport = {
      id: this.#id,
      ...offset,
      reachLeft: reach.left,
      reachTop: reach.top,
      serial: this.#serial,
      shiftLeft: this.#shift.left,
      shiftTop: this.#shift.top,
      atRest: this.#fingers.size === 0 && !this.#moving && !this.#autoMoves,
      takenOver: this.#takenOver,
    };
    if (this.#sent !== undefined && sameReport(this.#sent, report)) {
      return undefined;
    }
    this.#sent = report;
    return report;
  }

  #live(): Offset {
    return { left: this.#element.scrollLeft, top: this.#element.scrollTop };
  }

  #write(to: Offset): void {
    this.#circular?.place(to);
    this.#element.scrollTo({ ...to, behavior: 'instant' });
    this.#written = this.#live();
    this.#wroteAt = performance.now();
  }

  #see(offset: Offset, now: number): void {
    const seen = this.#seen;
    if (seen !== undefined && now <= seen.at) return;
    const over = seen === undefined ? 0 : (now - seen.at) / 1000;
    const speed = (side: keyof Offset): number =>
      seen === undefined || over * 1000 > SETTLE_MS
        ? 0
        : (offset[side] - seen.offset[side]) / over;
    this.#seen = {
      at: now,
      offset,
      speed: { left: speed('left'), top: speed('top') },
    };
  }

  #glideTo(to: Offset): void {
    this.#endDrive();
    this.#glide = to;
    this.#moving = true;
    this.#element.scrollTo({ ...to, behavior: 'smooth' });
    // Where the scroll goes nowhere (its target snaps to the offset) no event tells of it.
    this.#settle();
  }

  #driveTo(to: Offset): void {
    this.#glide = to;
    this.#moving = true;
    clearTimeout(this.#timer);
    if (this.#drive !== undefined) {
      this.#drive.left.aim(to.left);
      this.#drive.top.aim(to.top);
      return;
    }
    const live = this.#live();
    const now = performance.now();
    const seen = this.#seen;
    const { at, speed } = seen !== undefined && now - seen.at <= SETTLE_MS
      ? seen
      : { at: now, speed: ZERO };
    this.#drive = {
      left: new Drive(live.left, speed.left, to.left),
      top: new Drive(live.top, speed.top, to.top),
      since: at,
    };
    this.#suspendSnap();
    this.#write(live);
  }

  #stepDrive(now: number): void {
    const drive = this.#drive;
    if (drive === undefined) return;
    const seconds = Math.max(now - drive.since, 0) / 1000;
    drive.since = now;
    const near = 0.5 / devicePixelRatio;
    const landed = [
      drive.left.step(seconds, near),
      drive.top.step(seconds, near),
    ];
    this.#write({ left: drive.left.position, top: drive.top.position });
    this.#changed();
    if (landed.every(Boolean)) {
      this.#endDrive();
      this.#rest();
    }
  }

  #endDrive(): void {
    if (this.#drive === undefined) return;
    this.#drive = undefined;
    this.#resumeSnap();
  }

  /** A mandatory snap would take every step back. */
  #suspendSnap(): void {
    if (this.#element.style.scrollSnapType === 'none') return;
    this.#snapType = this.#element.style.scrollSnapType;
    this.#element.style.scrollSnapType = 'none';
  }

  #resumeSnap(): void {
    if (
      this.#auto !== undefined || this.#drive !== undefined
      || this.#snapType === undefined
    ) return;
    if (this.#element.style.scrollSnapType === 'none') {
      this.#element.style.scrollSnapType = this.#snapType;
    }
    this.#snapType = undefined;
  }

  #layCircular(): void {
    const wrap = this.#wrap;
    const held = this.#circular;
    if (
      held !== undefined && held.horizontal === wrap?.horizontal
      && held.period === wrap.period
    ) {
      held.read();
      held.place(this.#live());
      return;
    }
    if (held === undefined && wrap === undefined) return;
    const live = this.#live();
    const offset = held?.wrap(live) ?? live;
    held?.dispose();
    this.#circular = wrap && new CircularTrack(this.#element, wrap);
    this.#write(this.#circular?.raw(offset) ?? offset);
    this.#changed();
  }

  #correct(sum: Offset, before: Offset): void {
    const by = {
      left: sum.left - this.#shift.left,
      top: sum.top - this.#shift.top,
    };
    this.#shift = sum;
    this.#changed();
    const target = { left: before.left + by.left, top: before.top + by.top };
    const live = this.#live();
    if (target.left !== live.left || target.top !== live.top) {
      this.#write(target);
    } else this.#written = live;
    const glide = this.#glide;
    if (glide === undefined) return;
    const shifted = { left: glide.left + by.left, top: glide.top + by.top };
    if (this.#drive === undefined) {
      this.#glideTo(shifted);
      return;
    }
    this.#glide = shifted;
    this.#drive.left.shift(by.left);
    this.#drive.top.shift(by.top);
  }

  #perform(request: ScrollRequest): void {
    this.#serial = Math.max(this.#serial, request.serial);
    this.#changed();
    if (request.yieldsToPointer && this.#fingers.size > 0) return;
    if (request.continues !== 0) {
      if (request.continues <= this.#takenOver) return;
      if (
        request.smooth && this.#glide !== undefined
        && this.#circular === undefined
      ) {
        this.#driveTo({ left: request.left, top: request.top });
        return;
      }
    }
    this.#endDrive();
    this.#glide = undefined;
    const { left, top } = request;
    const target =
      this.#circular?.raw(request, request.smooth ? this.#live() : undefined)
        ?? { left, top };
    if (request.smooth) this.#glideTo(target);
    else this.#write(target);
  }

  #endAutoScroll(): void {
    if (this.#auto === undefined) return;
    this.#auto = undefined;
    this.#autoMoves = false;
    this.#resumeSnap();
    this.#changed();
  }

  #reach(live: Offset, now: number): Offset {
    const element = this.#element;
    let travel = ZERO;
    if (this.#glide !== undefined) {
      travel = {
        left: this.#glide.left - live.left,
        top: this.#glide.top - live.top,
      };
    } else if (
      this.#moving && this.#fingers.size === 0 && this.#seen !== undefined
      && now > this.#seen.at
    ) {
      const lead = (FLING_REACH_SECONDS * 1000) / (now - this.#seen.at);
      travel = {
        left: (live.left - this.#seen.offset.left) * lead,
        top: (live.top - this.#seen.offset.top) * lead,
      };
    }
    const wrap = this.#circular === undefined
      ? undefined
      : this.#wrap?.horizontal;
    return {
      left: wrap === true
        ? 0
        : clamp(
          live.left + travel.left,
          element.scrollWidth - element.clientWidth,
        ) - live.left,
      top: wrap === false
        ? 0
        : clamp(
          live.top + travel.top,
          element.scrollHeight - element.clientHeight,
        ) - live.top,
    };
  }

  readonly #scrolled = (event: Event): void => {
    if (event.target !== this.#element) return;
    const live = this.#live();
    this.#circular?.place(live);
    this.#changed();
    if (this.#fingers.size > 0) {
      this.#dragged = true;
      this.#takeOver();
    }
    if (this.#drive !== undefined) return;
    if (
      this.#written !== undefined && live.left === this.#written.left
      && live.top === this.#written.top
    ) return;
    this.#written = undefined;
    this.#moving = true;
    this.#settle('onscrollend' in window ? BACKSTOP_MS : SETTLE_MS);
  };

  readonly #ended = (event: Event): void => {
    if (event.target !== this.#element) return;
    if (this.#fingers.size > 0 || this.#drive !== undefined) return;
    if (this.#moving && performance.now() - this.#wroteAt < SETTLE_MS) {
      this.#settle();
    } else this.#rest();
  };

  #settle(after = SETTLE_MS): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.#rest, after);
  }

  readonly #rest = (): void => {
    clearTimeout(this.#timer);
    if (this.#fingers.size > 0) return;
    this.#moving = false;
    this.#glide = undefined;
    this.#dragged = false;
    const live = this.#live();
    if (this.#circular?.away(live) === true) {
      this.#write(this.#circular.raw(this.#circular.wrap(live)));
    }
    this.#changed();
  };

  readonly #touched = (event: TouchEvent): void => {
    for (const touch of event.changedTouches) {
      this.#fingers.add(touch.identifier);
      // On the target, which hears the end even where a flush removed it.
      for (const name of ['touchend', 'touchcancel'] as const) {
        touch.target.addEventListener(name, this.#released as EventListener, {
          passive: true,
        });
      }
    }
    if (this.#glide !== undefined) this.#takeOver();
    this.#changed();
  };

  readonly #wheeled = (event: WheelEvent): void => {
    // A pinch on a trackpad zooms.
    if (event.ctrlKey) return;
    this.#takeOver();
    this.#changed();
  };

  #takeOver(): void {
    this.#endDrive();
    this.#glide = undefined;
    this.#takenOver = this.#serial;
  }

  readonly #released = (event: TouchEvent): void => {
    for (const touch of event.changedTouches) {
      this.#fingers.delete(touch.identifier);
    }
    if (event.targetTouches.length === 0) {
      event.currentTarget?.removeEventListener(
        'touchend',
        this.#released as EventListener,
      );
      event.currentTarget?.removeEventListener(
        'touchcancel',
        this.#released as EventListener,
      );
    }
    if (this.#fingers.size > 0) return;
    if (this.#dragged) {
      // A fling, a snap or `scrollend` follows; if none does, this ends it.
      this.#moving = true;
      this.#settle();
    }
    this.#changed();
  };
}

export class Scrollers {
  readonly #post: (reports: ScrollReport[]) => void;
  readonly #scrollers = new Map<number, Scroller>();
  readonly #changed = new Set<number>();
  /** Those a flush has something for, and those whose items it can have moved. */
  readonly #flushed = new Set<number>();
  readonly #circular = new Set<number>();
  #frame: number | undefined;

  constructor(post: (reports: ScrollReport[]) => void) {
    this.#post = post;
  }

  track(id: number, element: HTMLElement, start: ScrollStart): void {
    let scroller = this.#scrollers.get(id);
    if (scroller?.element !== element) {
      this.untrack(id);
      scroller = new Scroller(id, element, () => {
        this.#changed.add(id);
        this.#wake();
      });
      this.#scrollers.set(id, scroller);
    }
    scroller.start(start);
    this.#flushed.add(id);
  }

  moving(element: HTMLElement): void {
    for (const [id, scroller] of this.#scrollers) {
      if (!element.contains(scroller.element)) continue;
      scroller.moving();
      this.#flushed.add(id);
    }
  }

  untrack(id: number): void {
    this.#scrollers.get(id)?.dispose();
    this.#scrollers.delete(id);
    this.#changed.delete(id);
    this.#circular.delete(id);
  }

  shift(id: number, left: number, top: number): void {
    this.#flushed.add(id);
    this.#scrollers.get(id)?.shift({ left, top });
  }

  circular(id: number, wrap: CircularAxis | undefined): void {
    this.#flushed.add(id);
    if (wrap === undefined) this.#circular.delete(id);
    else this.#circular.add(id);
    this.#scrollers.get(id)?.circular(wrap);
  }

  request(id: number, request: ScrollRequest): void {
    this.#flushed.add(id);
    this.#scrollers.get(id)?.request(request);
  }

  autoScroll(id: number, run: AutoScrollRequest): void {
    this.#scrollers.get(id)?.autoScroll(run);
  }

  afterFlush(): void {
    for (const id of this.#circular) this.#flushed.add(id);
    for (const id of this.#flushed) this.#scrollers.get(id)?.afterFlush();
    this.#flushed.clear();
  }

  dispose(): void {
    for (const id of [...this.#scrollers.keys()]) this.untrack(id);
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#frame = undefined;
  }

  #wake(): void {
    this.#frame ??= requestAnimationFrame((now) => {
      this.#frame = undefined;
      let running = false;
      for (const scroller of this.#scrollers.values()) {
        scroller.step(now);
        running ||= scroller.running;
      }
      const reports: ScrollReport[] = [];
      for (const id of this.#changed) {
        const report = this.#scrollers.get(id)?.report(now);
        if (report !== undefined) reports.push(report);
      }
      this.#changed.clear();
      if (running) this.#wake();
      if (reports.length > 0) this.#post(reports);
    });
  }
}
