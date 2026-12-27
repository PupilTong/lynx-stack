// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The state one card's host modules read: the page's base URL, the
// background function bodies the engine sent, the card's before boot
// and each fetched container's as it is installed, the URLs of the card and
// of those containers, the ports to the engine and to the main
// thread, and the realm's own entry points the host calls.
//
// It is a module variable, and the module is evaluated once per card
// (`../index.ts`). `../card.ts` fills it before it imports the realm
// (`../realm.ts`); the realm module hands over its entry points as it
// evaluates.

import type {
  BackgroundInitMessage,
  BackgroundToEngine,
  BackgroundToMain,
  DevtoolEvent,
  NativeModuleEvent,
} from '../../runtime/protocol.ts';
import { Gate } from '../gate.ts';
import { createModuleCalls, type ModuleCalls } from '../modules.ts';

/** The realm's exports the host calls into. */
export interface RealmEntries {
  runTimer(id: number): void;
  settleFuture(id: number, rejected: boolean, value: unknown): void;
  beginFrame(milliseconds: number): void;
  deliverMessage(data: unknown): void;
}

export interface BackgroundContext {
  baseUrl: string;
  bodies: Map<string, string>;
  fetched: Set<string>;
  /** The card's number in its Worker, web-core's `nativeApp.id`. */
  id: string;
  /** What the cards of the Worker share, one object for all of them. */
  sharedObject: Record<PropertyKey, unknown>;
  engine: MessagePort | undefined;
  main: MessagePort | undefined;
  namespaces: Map<string, Record<string, unknown>>;
  entries: RealmEntries | undefined;
  /** `web-core-wasm:worker` has run: its last statement read `workerName`. */
  scopeInstalled: boolean;
  closed: boolean;
  /** What the page gave the element for this thread, from `init`. */
  page: Pick<
    BackgroundInitMessage,
    'nativeModulesMap' | 'nativeModulesInitData' | 'napiModulesMap'
  >;
  /** The calls of the page's modules to the element. */
  calls: ModuleCalls;
  nativeModuleEvents: Gate<NativeModuleEvent>;
  napiModuleEvents: Gate<unknown>;
  devtoolEvents: Gate<DevtoolEvent>;
  i18nResources: Gate<unknown>;
  /** Take back what the card put where its Worker keeps it, run when the card ends. */
  cleanups: (() => void)[];
  toEngine(message: BackgroundToEngine): void;
  toMain(message: BackgroundToMain): void;
}

export const context: BackgroundContext = {
  baseUrl: '',
  bodies: new Map(),
  fetched: new Set(),
  id: '',
  sharedObject: {},
  engine: undefined,
  main: undefined,
  namespaces: new Map(),
  entries: undefined,
  scopeInstalled: false,
  closed: false,
  page: {
    nativeModulesMap: {},
    nativeModulesInitData: undefined,
    napiModulesMap: {},
  },
  calls: createModuleCalls((message) => {
    context.toMain(message);
  }),
  nativeModuleEvents: new Gate(),
  napiModuleEvents: new Gate(),
  devtoolEvents: new Gate(),
  i18nResources: new Gate(),
  cleanups: [],
  toEngine(message: BackgroundToEngine): void {
    context.engine?.postMessage(message);
  },
  toMain(message: BackgroundToMain): void {
    context.main?.postMessage(message);
  },
};

export function entries(): RealmEntries {
  if (context.entries === undefined) {
    throw new Error(
      'the host called the BTS before its built-ins were evaluated',
    );
  }
  return context.entries;
}
