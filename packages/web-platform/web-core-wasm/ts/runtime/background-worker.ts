// Copyright (C) 2025 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Derived from `packages/web-platform/web-core` 0.29.0,
// `ts/client/mainthread/Background.ts`.
//
// A card's place in a BTS Worker, seen from the main thread: which Worker the
// card runs in, the channel to it there, and when the Worker ends.
//
// The views of one document that carry the same `lynx-group-id` share a
// Worker, web-core's rule (`Background.ts`); a view without one has a Worker
// of its own. With `lynx-group-scope="page"` the group is that of the page's
// same-origin frames (`page-worker-group.ts`), or the document's, with a
// warning, where frames cannot share one. So an instance does not own a
// Worker. It joins, gets a channel of its own to its card, and leaves; the
// last card to leave ends the Worker. The Worker itself is posted nothing but
// `init` and, when it is a `SharedWorker`, `close`.
//
// Leaving posts `dispose` to the card first. In the usual order the card has
// ended by then and hears nothing; it is for a card whose engine did
// not end it (`ts/background/card.ts`), and for a frame that is removed or
// navigates while the page's Worker goes on: nothing disconnects its views,
// and its engine ends with it. `pagehide` is where that shows, and
// what is posted there must be posted synchronously.

import type { LynxGroupScope } from '../client/types.ts';
import { acquirePageWorker, type PageWorker } from './page-worker-group.ts';
import type {
  BackgroundInitMessage,
  BackgroundToMain,
  MainToBackground,
} from './protocol.ts';

export interface BackgroundCard {
  post(message: MainToBackground, transfer?: Transferable[]): void;
  /** Ends the card, and its Worker when it was the last one there. */
  leave(): void;
}

function createWorker(): Worker {
  return new Worker(new URL('../background/index.js', import.meta.url), {
    type: 'module',
    name: 'lynx-bg',
  });
}

interface Group {
  worker: Worker;
  cards: number;
}

const documentGroups = new Map<number, Group>();

function joinDocumentGroup(id: number): PageWorker {
  const group = documentGroups.get(id) ?? { worker: createWorker(), cards: 0 };
  documentGroups.set(id, group);
  group.cards += 1;
  return {
    receiver: group.worker,
    errors: group.worker,
    release() {
      group.cards -= 1;
      if (group.cards > 0) return;
      documentGroups.delete(id);
      group.worker.terminate();
    },
  };
}

function ownWorker(): PageWorker {
  const worker = createWorker();
  return {
    receiver: worker,
    errors: worker,
    release() {
      worker.terminate();
    },
  };
}

/** The page's Worker for a view that asks for it, or `undefined` with a warning. The texts are web-core's. */
function joinPageGroup(
  id: number | undefined,
  scope: string,
): PageWorker | undefined {
  if (scope === 'document') return undefined;
  if (scope !== 'page') {
    console.warn(
      `[lynx-web] Unknown lynx-group-scope "${scope}", using "document" instead.`,
    );
    return undefined;
  }
  if (id === undefined) {
    console.warn(
      '[lynx-web] lynx-group-scope="page" has no effect without lynx-group-id.',
    );
    return undefined;
  }
  const pageWorker = acquirePageWorker(id, createWorker);
  if (pageWorker === undefined) {
    console.warn(
      '[lynx-web] lynx-group-scope="page" cannot share a worker from this frame, using "document" instead. Without a same-origin page, it needs SharedWorker, and this frame must not be inside a shadow root.',
    );
  }
  return pageWorker;
}

/**
 * Starts a card in the BTS Worker of `groupId`, or in one of its own.
 * `receive` hears the card; `fail` hears that the Worker could not be loaded.
 */
export function joinBackgroundWorker(
  init: Omit<BackgroundInitMessage, 'type' | 'main' | 'grouped'>,
  groupId: number | undefined,
  groupScope: LynxGroupScope,
  receive: (message: BackgroundToMain) => void,
  fail: (error: Error) => void,
): BackgroundCard {
  const pageWorker = joinPageGroup(groupId, groupScope);
  const { receiver, errors, release } = pageWorker
    ?? (groupId === undefined ? ownWorker() : joinDocumentGroup(groupId));
  // An exception of a script does not come here: the Worker handles its own.
  const failed = (event: Event): void => {
    event.preventDefault();
    fail(
      new Error(
        (event as ErrorEvent).message || 'the BTS Worker failed to load',
      ),
    );
  };
  errors.addEventListener('error', failed);
  const { port1, port2 } = new MessageChannel();
  port1.addEventListener('message', (event: MessageEvent<BackgroundToMain>) => {
    const { data } = event;
    if (data.type !== 'requestAnimationFrame') {
      receive(data);
      return;
    }
    requestAnimationFrame((time) => {
      port1.postMessage(
        {
          type: 'animationFrame',
          id: data.id,
          time: performance.timeOrigin + time,
        } satisfies MainToBackground,
      );
    });
  });
  port1.start();
  const message: BackgroundInitMessage = {
    ...init,
    type: 'init',
    main: port2,
    grouped: groupId !== undefined,
  };
  receiver.postMessage(message, [message.engine, message.main]);
  let left = false;
  const leave = (): void => {
    if (left) return;
    left = true;
    window.removeEventListener('pagehide', hidden);
    errors.removeEventListener('error', failed);
    port1.postMessage({ type: 'dispose' } satisfies MainToBackground);
    release();
  };
  const hidden = (event: PageTransitionEvent): void => {
    // The whole page enters the back/forward cache and may come back.
    if (!event.persisted) leave();
  };
  if (pageWorker !== undefined) window.addEventListener('pagehide', hidden);
  return {
    post(message, transfer = []) {
      port1.postMessage(message, transfer);
    },
    leave,
  };
}
