// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { EventTarget, installEventHandler } from 'web-core-wasm:event-target';
// The card URL — the view's card URL (a container page's container URL), or
// else the entry's own response URL — which `__WebCoreWasmInitEntry` names
// before the entry's body runs; a live binding, read at each construction.
// `web-core-wasm:runtime` imports this module for its type alone, so the import
// below is no cycle.
import { __Card__ } from 'web-core-wasm:runtime';
import {
  createWorker,
  sendWorkerMessage,
  terminateWorker,
} from 'web-core-wasm-internal:host';

// Main-thread-only `web-core-wasm-internal` exports. Each object owns a context
// on the group's existing worker thread. A message crosses as a structured
// clone: the host posts it to a port, so `undefined`, `NaN`, `Date`, `BigInt`,
// typed arrays, cycles and shared references survive, and a value it refuses —
// a function, a `Symbol`, a `Map` — throws synchronously here. Transfer lists
// remain unsupported.
const workers: Map<number, WeakRef<Worker>> = new Map();
const registry = new FinalizationRegistry<number>(key => {
  if (workers.delete(key)) terminateWorker(key);
});

/** A message the worker's script posted, as its `Worker` dispatches it. */
interface WorkerMessageEvent {
  type: 'message';
  data: unknown;
  target: Worker;
}

/**
 * An error the host reported for the worker — an exception its script threw,
 * or its script or realm failing — with the fields of the host's report.
 */
interface WorkerErrorEvent {
  type: 'error';
  message: string;
  filename: string;
  lineno: number;
  colno: number;
  target: Worker;
}

/** Reads a `Worker`'s host key; set by the class's static block below. */
let keyOfWorker: (worker: Worker) => number;

/**
 * The key the host names `worker` by, for the boots that connect it as a
 * card's BTS (`__WebCoreWasmConnectBackground`): an engine export, not part of
 * the W3C class.
 */
export function __WebCoreWasmWorkerKey(worker: Worker): number {
  return keyOfWorker(worker);
}

/**
 * What the constructor is passed, after the W3C arguments, by
 * `__WebCoreWasmBackgroundWorker` alone: no other caller holds it.
 */
const background: unique symbol = Symbol('background');

/**
 * A card's BTS: the worker at `web-core-wasm:bts`, named `lynx-bg`, which the host
 * starts as a BTS. A BTS is the one kind of worker that loads the view's
 * native modules' BTS ES modules (`lynx:<name>`); a worker a card constructs
 * itself is a plain `Worker` and loads none, whatever its URL. An engine
 * export for the boots, not part of the W3C class.
 */
export function __WebCoreWasmBackgroundWorker(): Worker {
  return new Worker('web-core-wasm:bts', { name: 'lynx-bg' }, background);
}

/** Main-thread-only Worker context constructor. */
export class Worker extends EventTarget {
  #key: number;

  static {
    keyOfWorker = worker => worker.#key;
  }
  declare onmessage: ((event: WorkerMessageEvent) => void) | null;
  declare onerror: ((event: WorkerErrorEvent) => void) | null;

  /**
   * Scripts run as modules, including when options are omitted. Only built-in
   * imports are available on the worker runtime today.
   */
  constructor(
    scriptURL: unknown,
    options: { name?: unknown; type?: string } | null = {},
    role?: typeof background,
  ) {
    super();
    if (arguments.length === 0) {
      throw new TypeError('Worker requires a script URL');
    }
    const url = String(scriptURL);
    if (options != null && typeof options !== 'object') {
      throw new TypeError('Worker options must be an object');
    }
    if (options?.type !== undefined && options.type !== 'module') {
      throw new TypeError('workers support only module scripts');
    }
    const name = options?.name === undefined ? '' : String(options.name);
    // A relative URL resolves against the page's card — its container, or
    // its entry where it has none — as a browser's resolves against the
    // document that constructs the worker: the host
    // joins the two by URL rules and does not keep `__Card__`. One that
    // does not resolve is HTML's `SyntaxError`: the host answers `null` for
    // it rather than throwing, because every error a host member throws is
    // an `InternalError`, and the class is this realm's to choose.
    const key = createWorker(url, name, __Card__, role === background);
    if (key === null) {
      throw new SyntaxError(
        `Worker script URL \`${url}\` does not resolve against \`${__Card__}\``,
      );
    }
    this.#key = key;
    this.onmessage = null;
    this.onerror = null;
    installEventHandler(this, 'message');
    installEventHandler(this, 'error');
    workers.set(this.#key, new WeakRef(this));
    registry.register(this, this.#key, this);
  }

  postMessage(message: unknown, transfer?: unknown) {
    if (transfer !== undefined) {
      throw new TypeError('postMessage has no transfer list');
    }
    // Serialized whether or not this worker still runs, as HTML's
    // StructuredSerialize comes before the "is it terminated" check: a
    // refused value throws here either way. The host drops a message for a
    // worker it no longer names.
    sendWorkerMessage(this.#key, message);
  }

  terminate() {
    registry.unregister(this);
    if (workers.delete(this.#key)) {
      terminateWorker(this.#key);
      this.dispatchEvent({ type: '__web-core-wasm:close' });
    }
  }

  override get [Symbol.toStringTag]() {
    return 'Worker';
  }
}

/**
 * A worker event already routed to its owning view. Ended workers discard
 * late events, including ones queued before terminate() on the other thread.
 */
export function __WebCoreWasmDispatchWorkerEvent(
  key: number,
  kind: string,
  data: unknown,
  filename: string,
  lineno: number,
  colno: number,
) {
  const worker = workers.get(key)?.deref();
  if (worker === undefined) return;
  if (kind === 'closed' || kind === 'failed') {
    workers.delete(key);
    registry.unregister(worker);
  }
  if (kind === 'message') {
    worker.dispatchEvent({ type: 'message', data, target: worker });
  } else if (kind === 'error' || kind === 'failed') {
    // A listener that throws is reported by the EventTarget walk and never
    // reaches here, so the close notification needs no guarding.
    worker.dispatchEvent({
      type: 'error',
      message: String(data),
      filename,
      lineno,
      colno,
      target: worker,
    });
    if (kind === 'failed') {
      worker.dispatchEvent({ type: '__web-core-wasm:close' });
    }
  } else if (kind === 'closed') {
    // Internal notification: MTS disposal must not await a reply from a
    // worker which has already closed or failed to open its realm.
    worker.dispatchEvent({ type: '__web-core-wasm:close' });
  }
}
