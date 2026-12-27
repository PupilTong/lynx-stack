// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Derived from `packages/web-platform/web-core` 0.29.0,
// `ts/client/background/background-apis/createAnimationFrame.ts`.
//
// `requestAnimationFrame` of a card in a `SharedWorker`, which has none: the
// frames are those of the card's page, asked of the main thread on the card's
// port, as web-core's `createAnimationFrame.ts` does.
//
// The host asks for one frame at a time (`createFrameDemand`). A cancelled
// request is dropped here; the page's answer to it finds nothing to call.

import type {
  BackgroundToMain,
  MainToBackground,
} from '../runtime/protocol.ts';

export interface PageFrames {
  requestAnimationFrame(callback: (time: number) => void): number;
  cancelAnimationFrame(id: number): void;
}

export function createPageFrames(main: MessagePort): PageFrames {
  const callbacks = new Map<number, (time: number) => void>();
  let next = 1;
  main.addEventListener(
    'message',
    ({ data }: MessageEvent<MainToBackground>) => {
      if (data.type !== 'animationFrame') return;
      const callback = callbacks.get(data.id);
      callbacks.delete(data.id);
      // This Worker has a time origin of its own.
      callback?.(data.time - performance.timeOrigin);
    },
  );
  return {
    requestAnimationFrame(callback) {
      const id = next;
      next += 1;
      callbacks.set(id, callback);
      main.postMessage(
        { type: 'requestAnimationFrame', id } satisfies BackgroundToMain,
      );
      return id;
    },
    cancelAnimationFrame(id) {
      callbacks.delete(id);
    },
  };
}
