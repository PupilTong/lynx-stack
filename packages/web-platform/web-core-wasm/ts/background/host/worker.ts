// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm-internal:worker` of the BTS realm: what `web-core-wasm:worker`
// installs the worker global scope over. A message goes to the engine on the
// card's port, wrapped as `message`. `closeWorker` ends this card's deliveries
// and tells the engine side, whose `Worker` then hears `closed`. Only the scope
// object's `close` calls it: a card body's bare `close()` is the browser's,
// which ends the Worker, as in web-core.

import { context } from './context.ts';

export function postWorkerMessage(data: unknown): void {
  context.toEngine({ kind: 'message', data });
}

export function closeWorker(): void {
  if (context.closed) return;
  context.closed = true;
  context.toEngine({ kind: 'closed' });
}

export function workerName(): string {
  context.scopeInstalled = true;
  return 'lynx-bg';
}

/** One object for every card of the Worker. This module is evaluated with the realm, after `context` has it. */
export const sharedObject: Record<PropertyKey, unknown> = context.sharedObject;
