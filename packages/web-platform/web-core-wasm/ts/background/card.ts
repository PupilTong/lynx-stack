// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// One card of the BTS Worker: the entry of the program `index.ts` evaluates
// once per card. Its module variables, the host's (`host/`) and the
// built-ins' are this card's, and `globalThis` in it is the card's scope
// object; `self` is the Worker's global.
//
// The card has two ports from its `init`. The engine's first message
// is `sources`, the card's background function bodies, which the realm's
// synchronous loads are answered from; only then is the realm evaluated. A
// message that arrives before the realm's worker scope is installed
// (`web-core-wasm:worker` has not run) waits, and is delivered in order
// afterwards. A `container` adds the
// bodies of one more container, and the `fetched` behind it settles the
// future that asked for it.
//
// A card ends without its Worker. In the usual order the main-thread realm
// posts the runtime's `dispose`, hears `disposed` and ends the card with
// `terminate`. The main thread's `dispose` is for a card whose engine
// cannot do that: one that never started, one that did not answer in time,
// one whose page is going away. It runs the same cleanup unless it has run.
// `release` then leaves nothing in the Worker that calls into the card or
// holds it: its timers and frames, its shared-data observers, its loader on
// the Worker's global, its ports and its task channel. web-core clears
// neither timers nor observers.

import type {
  BackgroundInitMessage,
  EngineToBackground,
  MainToBackground,
} from '../runtime/protocol.ts';
import { closeTasks, queueTask } from '../shared/realm-host.ts';
import { context, entries } from './host/context.ts';
import {
  clearSchedule,
  enter,
  fetchAnswered,
  loaded,
  reportThrown,
} from './host/host.ts';

export { reportThrown };

const DISPOSE = { webCoreWasm: 'runtime', method: 'dispose' };

const waiting: unknown[] = [];
let booted = false;
let disposed = false;
let released = false;

function deliver(data: unknown): void {
  if (
    (data as Partial<typeof DISPOSE> | null)?.webCoreWasm
      === DISPOSE.webCoreWasm
    && (data as typeof DISPOSE).method === DISPOSE.method
  ) disposed = true;
  if (!booted || !context.scopeInstalled) {
    waiting.push(data);
    return;
  }
  enter(() => {
    entries().deliverMessage(data);
  });
}

/** Keeps function bodies, flattened as URL then text. */
function hold(bodies: string[]): void {
  for (let index = 0; index + 1 < bodies.length; index += 2) {
    context.bodies.set(bodies[index] as string, bodies[index + 1] as string);
  }
}

async function boot(
  cardUrl: string,
  baseUrl: string,
  bodies: string[],
): Promise<void> {
  context.fetched.add(cardUrl);
  context.baseUrl = baseUrl;
  hold(bodies);
  await import('./realm.ts');
  booted = true;
  for (const data of waiting.splice(0)) deliver(data);
}

function release(): void {
  if (released) return;
  released = true;
  context.closed = true;
  for (const undo of context.cleanups.splice(0)) undo();
  clearSchedule();
  closeTasks();
  context.engine?.close();
  context.main?.close();
}

function receiveEngine(message: EngineToBackground): void {
  switch (message.kind) {
    case 'sources':
      boot(message.cardUrl, message.baseUrl, message.bodies).catch(
        reportThrown,
      );
      return;
    case 'container':
      hold(message.bodies);
      context.fetched.add(message.url);
      return;
    case 'fetched':
      fetchAnswered(message.id, message.error);
      return;
    case 'message':
      if (!context.closed) deliver(message.data);
      return;
    case 'i18nResource':
      context.i18nResources.deliver(message.resource);
      return;
    case 'terminate':
      release();
      return;
  }
}

function receiveMain(message: MainToBackground): void {
  switch (message.type) {
    case 'loaded':
      loaded(message);
      return;
    case 'moduleAnswer':
      context.calls.answered(message);
      return;
    case 'nativeModuleEvent':
      context.nativeModuleEvents.deliver(message.event);
      return;
    case 'napiModuleEvent':
      context.napiModuleEvents.deliver(message.data);
      return;
    case 'devtoolEvent':
      context.devtoolEvents.deliver(message.event);
      return;
    case 'animationFrame':
      // `page-frames.ts` listens for it on the same port.
      return;
    case 'dispose':
      if (booted && !disposed) deliver(DISPOSE);
      // The runtime's cleanup ends in a promise job, which runs before this.
      queueTask(release);
      return;
  }
}

export function startCard(
  id: string,
  sharedObject: Record<PropertyKey, unknown>,
  init: BackgroundInitMessage,
): void {
  context.id = id;
  context.sharedObject = sharedObject;
  context.page = init;
  context.engine = init.engine;
  context.main = init.main;
  init.engine.addEventListener(
    'message',
    (event: MessageEvent<EngineToBackground>) => {
      receiveEngine(event.data);
    },
  );
  init.engine.start();
  init.main.addEventListener(
    'message',
    (event: MessageEvent<MainToBackground>) => {
      receiveMain(event.data);
    },
  );
  init.main.start();
}
