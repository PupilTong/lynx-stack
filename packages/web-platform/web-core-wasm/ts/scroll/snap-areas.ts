// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The snap area of a box with a transform.
//
// css-scroll-snap-1 takes the area of a transformed box from the transformed
// box, and Chrome does. The engine takes it from the box it laid out
// (`web-core-engine/src/scroll/snap.rs`), as the components expect: an item of
// a `coverflow` swiper is turned by its place in the scrollport, so its turned
// box is another one at every offset, and under the scroller's `perspective` a
// turned item of a circular swiper is projected far away. A scroll then snaps
// to a place that is none as soon as it is reached.
//
// So an element with both has an invisible sibling that has its box, no
// transform and its snap alignment, and does not snap itself. The sibling is
// a child of the same scroller, where a circular one places it with the items.

const ALIGN = 'scroll-snap-align';
const PROPERTIES = new Set([
  ALIGN,
  'scroll-snap-stop',
  'scroll-margin-top',
  'scroll-margin-right',
  'scroll-margin-bottom',
  'scroll-margin-left',
]);
const BOX = ['left', 'top', 'width', 'height'] as const;

export const SNAP_AREA_ATTRIBUTE = 'l-snap';

interface Snapping {
  element: HTMLElement;
  /** What the engine sent for the element, which has `none` while the area stands for it. */
  align: string;
  area: HTMLElement | undefined;
}

export class SnapAreas {
  readonly #snapping = new Map<number, Snapping>();

  /** After the engine's `value` for `property` was set on `element`; `''` where it took it away. */
  styled(
    id: number,
    element: HTMLElement,
    property: string,
    value: string,
  ): void {
    if (property === ALIGN) {
      const held = this.#snapping.get(id);
      if (held !== undefined) held.align = value;
      else if (value !== '') {
        this.#snapping.set(id, { element, align: value, area: undefined });
      }
      return;
    }
    if (!PROPERTIES.has(property)) return;
    this.#snapping.get(id)?.area?.style.setProperty(property, value);
  }

  forget(id: number): void {
    this.#snapping.get(id)?.area?.remove();
    this.#snapping.delete(id);
  }

  /** With every box in place, before the scrollers are written. */
  afterFlush(): void {
    for (const [id, held] of this.#snapping) {
      const { element, align } = held;
      const parent = element.parentElement;
      const turned = parent !== null && align !== ''
        && element.style.transform !== '';
      if (!turned) {
        held.area?.remove();
        if (held.area !== undefined) element.style.setProperty(ALIGN, align);
        held.area = undefined;
        if (align === '') this.#snapping.delete(id);
        continue;
      }
      const area = (held.area ??= this.#make(element));
      if (area.parentElement !== parent) parent.append(area);
      for (const name of BOX) {
        if (area.style[name] !== element.style[name]) {
          area.style[name] = element.style[name];
        }
      }
      if (area.style.getPropertyValue(ALIGN) !== align) {
        area.style.setProperty(ALIGN, align);
      }
      if (element.style.getPropertyValue(ALIGN) !== 'none') {
        element.style.setProperty(ALIGN, 'none');
      }
    }
  }

  dispose(): void {
    for (const id of [...this.#snapping.keys()]) this.forget(id);
  }

  #make(element: HTMLElement): HTMLElement {
    const area = element.ownerDocument.createElement('div');
    area.setAttribute(SNAP_AREA_ATTRIBUTE, '');
    area.style.cssText = 'visibility:hidden;pointer-events:none;';
    for (const name of PROPERTIES) {
      area.style.setProperty(name, element.style.getPropertyValue(name));
    }
    return area;
  }
}
