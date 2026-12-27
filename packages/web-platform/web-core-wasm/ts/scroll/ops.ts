// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The UI ops of what the browser scrolls, opcodes 16 to 23, as
// `src/ops/scroll.rs` writes them. `ts/ops.ts` checks a record's length
// against `SCROLL_OPERANDS` and passes the op on as one object; there are at
// most a few of them in a flush. `driver.ts` carries them out.

import type {
  AutoScrollRequest,
  ScrollRequest,
  ScrollStart,
} from './scrollers.ts';
import type { CircularAxis } from './circular.ts';
import type { StickyBox, StickyRect } from './sticky.ts';

export const FIRST_SCROLL_OPCODE = 16;

export const ScrollOpcode = {
  Shift: 16,
  Track: 17,
  SetCircular: 18,
  ScrollTo: 19,
  AutoScroll: 20,
  SetSticky: 21,
  ClearSticky: 22,
  SetFoldSlot: 23,
} as const;

/** The operand words of each, in the order of the opcodes. */
export const SCROLL_OPERANDS: readonly number[] = [3, 5, 3, 6, 4, 14, 1, 2];

export type ScrollOp =
  | { type: 'shift'; id: number; left: number; top: number }
  | { type: 'track'; id: number; start: ScrollStart }
  | { type: 'circular'; id: number; axis: CircularAxis | undefined }
  | { type: 'scrollTo'; id: number; request: ScrollRequest }
  | { type: 'autoScroll'; id: number; run: AutoScrollRequest }
  | { type: 'sticky'; id: number; box: StickyBox | undefined }
  /** `coordinator` is `NONE` where the slot folds nothing. */
  | { type: 'foldSlot'; id: number; coordinator: number };

/** The op of opcode `code` whose operands start at word `o` of `w`, which `f` reads as floats. */
export function readScrollOp(
  code: number,
  w: Uint32Array,
  f: Float32Array,
  o: number,
): ScrollOp {
  const id = w[o]!;
  const rect = (at: number): StickyRect => ({
    left: f[at]!,
    top: f[at + 1]!,
    width: f[at + 2]!,
    height: f[at + 3]!,
  });
  const set = (at: number, bit: number): boolean => (w[at]! & bit) !== 0;
  switch (code) {
    case ScrollOpcode.Shift:
      return { type: 'shift', id, left: f[o + 1]!, top: f[o + 2]! };
    case ScrollOpcode.Track:
      return {
        type: 'track',
        id,
        start: {
          left: f[o + 1]!,
          top: f[o + 2]!,
          shiftLeft: f[o + 3]!,
          shiftTop: f[o + 4]!,
        },
      };
    case ScrollOpcode.SetCircular:
      return {
        type: 'circular',
        id,
        axis: f[o + 2]! > 0
          ? { horizontal: set(o + 1, 1), period: f[o + 2]! }
          : undefined,
      };
    case ScrollOpcode.ScrollTo:
      return {
        type: 'scrollTo',
        id,
        request: {
          serial: w[o + 1]!,
          left: f[o + 2]!,
          top: f[o + 3]!,
          smooth: set(o + 4, 1),
          yieldsToPointer: set(o + 4, 2),
          continues: w[o + 5]!,
        },
      };
    case ScrollOpcode.AutoScroll:
      return {
        type: 'autoScroll',
        id,
        run: {
          serial: w[o + 1]!,
          rate: f[o + 2]!,
          horizontal: set(o + 3, 1),
          stopAtEdge: set(o + 3, 2),
        },
      };
    case ScrollOpcode.SetSticky: {
      const inset = (
        side: number,
      ): number | null => (set(o + 1, 1 << side) ? f[o + 2 + side]! : null);
      return {
        type: 'sticky',
        id,
        box: {
          insets: {
            top: inset(0),
            right: inset(1),
            bottom: inset(2),
            left: inset(3),
          },
          box: rect(o + 6),
          containing: rect(o + 10),
        },
      };
    }
    case ScrollOpcode.ClearSticky:
      return { type: 'sticky', id, box: undefined };
    case ScrollOpcode.SetFoldSlot:
      return { type: 'foldSlot', id, coordinator: w[o + 1]! };
    default:
      throw new Error(`opcode ${String(code)} is no scroll op`);
  }
}
