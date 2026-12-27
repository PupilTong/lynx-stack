// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Carries out the scroll ops of a flush (`ops.ts`) on the elements the
// applier made: it holds the view's `Scrollers`, wraps the sticky boxes, keeps
// one `FoldOrder` per fold slot and the snap areas of transformed boxes. The
// applier calls it where the op stands in the flush and tells it which
// elements move or go.
//
// An element that is taken out of the document or put elsewhere in it loses
// its scroll offset, and so does every scroller inside it. The engine does
// not know that and need not: where each scroller was is read here before the
// move, and it is taken back there after the flush. A finger on it is lost.

import { NONE } from '../ops.ts';
import type { ScrollReport } from '../runtime/protocol.ts';
import { FoldOrder } from './fold-order.ts';
import type { ScrollOp } from './ops.ts';
import { Scrollers } from './scrollers.ts';
import { SnapAreas } from './snap-areas.ts';
import { placeSticky, releaseSticky, stickyWrapperOf } from './sticky.ts';

export class ScrollDriver {
  readonly #elementOf: (id: number) => HTMLElement;
  readonly #scrollers: Scrollers;
  readonly #snapAreas = new SnapAreas();
  readonly #folds = new Map<number, FoldOrder>();

  constructor(
    elementOf: (id: number) => HTMLElement,
    post: (reports: ScrollReport[]) => void,
  ) {
    this.#elementOf = elementOf;
    this.#scrollers = new Scrollers(post);
  }

  apply(op: ScrollOp): void {
    const element = this.#elementOf(op.id);
    switch (op.type) {
      case 'shift':
        this.#scrollers.shift(op.id, op.left, op.top);
        return;
      case 'track':
        this.#scrollers.track(op.id, element, op.start);
        return;
      case 'circular':
        this.#scrollers.circular(op.id, op.axis);
        return;
      case 'scrollTo':
        this.#scrollers.request(op.id, op.request);
        return;
      case 'autoScroll':
        this.#scrollers.autoScroll(op.id, op.run);
        return;
      case 'sticky':
        if (op.box === undefined || stickyWrapperOf(element) === element) {
          this.moving(element);
        }
        if (op.box === undefined) releaseSticky(element);
        else placeSticky(element, op.box);
        return;
      case 'foldSlot':
        this.#folds.get(op.id)?.dispose();
        this.#folds.delete(op.id);
        if (op.coordinator !== NONE) {
          this.#folds.set(
            op.id,
            new FoldOrder(this.#elementOf(op.coordinator), element),
          );
        }
        return;
    }
  }

  /** After the engine's value of a property reached `element`; `''` where it was removed. */
  styled(
    id: number,
    element: HTMLElement,
    property: string,
    value: string,
  ): void {
    this.#snapAreas.styled(id, element, property, value);
  }

  /** Before `element` leaves its place in the document. */
  moving(element: HTMLElement): void {
    if (element.isConnected) this.#scrollers.moving(element);
  }

  /** Node `id` scrolls no longer. */
  untrack(id: number): void {
    this.#scrollers.untrack(id);
  }

  /** Node `id` is destroyed. */
  forget(id: number): void {
    this.#snapAreas.forget(id);
    this.#scrollers.untrack(id);
    this.#folds.get(id)?.dispose();
    this.#folds.delete(id);
  }

  afterFlush(): void {
    this.#snapAreas.afterFlush();
    this.#scrollers.afterFlush();
  }

  dispose(): void {
    this.#snapAreas.dispose();
    this.#scrollers.dispose();
    for (const fold of this.#folds.values()) fold.dispose();
    this.#folds.clear();
  }
}
