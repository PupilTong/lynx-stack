// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The state the engine realm's host modules read: the card's `Engine`, the
// card's URL and the page's base URL, the URLs of the containers installed
// so far, the startup strings the realm reads once, the channel to the BTS
// Worker, and the realm's own entry points the host calls (a timer's
// callback, a frame, a dispatch segment, intersection entries, a
// worker event).
//
// The program (`../index.ts`) fills it before it imports the realm
// (`../realm.ts`), because the built-ins read the startup strings while
// they are evaluated; the realm module hands over its entry points as it
// evaluates. Nothing here runs JavaScript of a card.

import type { Engine } from '../../engine/web_core_wasm.js';
import type {
  EngineToBackground,
  EngineToMain,
} from '../../runtime/protocol.ts';

/** The realm's exports the host calls into, by name. */
export interface RealmEntries {
  runTimer(id: number): void;
  settleFuture(id: number, rejected: boolean, value: unknown): void;
  beginFrame(milliseconds: number): void;
  dispatchEvent(...args: unknown[]): unknown;
  intersections(observer: number, entries: ArrayBuffer): void;
  deliverWorkerEvent(
    key: number,
    kind: string,
    data: unknown,
    filename: string,
    lineno: number,
    colno: number,
  ): void;
}

export interface Startup {
  initData: string | undefined;
  globalProps: string | undefined;
  initialProcessor: string | undefined;
}

export interface EngineContext {
  engine: Engine | undefined;
  cardUrl: string;
  baseUrl: string;
  fetched: Set<string>;
  startup: Startup;
  entries: RealmEntries | undefined;
  background: MessagePort | undefined;
  backgroundStarted: boolean;
  timeOrigin: number;
  commitScheduled: boolean;
  engineEventsScheduled: boolean;
  post(message: EngineToMain): void;
  postFlush(bytes: Uint8Array | undefined): void;
  toBackground(message: EngineToBackground): void;
  mainThreadModule(name: string): unknown;
  checkFinish(duration: number, iterations: number): string | undefined;
}

export const context: EngineContext = {
  engine: undefined,
  cardUrl: '',
  baseUrl: '',
  fetched: new Set(),
  startup: {
    initData: undefined,
    globalProps: undefined,
    initialProcessor: undefined,
  },
  entries: undefined,
  background: undefined,
  backgroundStarted: false,
  timeOrigin: performance.now(),
  commitScheduled: false,
  engineEventsScheduled: false,
  post: () => {},
  postFlush: () => {},
  toBackground(message: EngineToBackground): void {
    context.background?.postMessage(message);
  },
  mainThreadModule: () => undefined,
  checkFinish: () => undefined,
};

export function engine(): Engine {
  if (context.engine === undefined) {
    throw new Error('the realm called the host before the engine exists');
  }
  return context.engine;
}

export function entries(): RealmEntries {
  if (context.entries === undefined) {
    throw new Error(
      'the host called the realm before its built-ins were evaluated',
    );
  }
  return context.entries;
}
