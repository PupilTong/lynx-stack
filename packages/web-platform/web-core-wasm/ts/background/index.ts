// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The BTS Worker: a Worker program that runs the background script of one or
// more cards, as web-core's `background/index.ts` does. It has no wasm.
//
// Each `init` message starts one card. The built-ins of
// `ts/builtins` keep one realm's state in module variables and on
// their global, and this package's host modules (`host/`) keep one card's, so
// `scripts/build-programs.ts` writes all of them as one function,
// `evaluateCard`, whose parameter is the global they see. It is called once
// per card with a plain object, and each call makes every variable again.
// The function's text is parsed once for the Worker.
//
// Card code does not run in that function. A card body is compiled with
// `new Function`, so its free names and its `globalThis` are this Worker's
// own, which the cards share, and what belongs to one card (`lynx`,
// `console`, `setTimeout`, ...) reaches it as a parameter. That is web-core's
// separation between the cards of a group.
//
// The scope object carries what the card's program reads off its global
// before the built-ins write theirs over it: the browser's functions, bound,
// since a method of the Worker's global rejects another receiver.
//
// The Worker is a dedicated one or, for a group shared between the frames of
// a page that cannot own it, a `SharedWorker`: then each frame's port takes
// the place of the Worker's own channel, `close` ends the Worker, and the
// animation frames a `SharedWorker` lacks come from the card's page.
//
// An exception no card's host caught is seen here, on the Worker's global,
// with nothing that names a card. A Worker made for a view without a group
// has one card, whose `error` event reports it. A Worker made for a group
// logs it to its console, however many cards it holds at the time, and
// stops it there: the browser would report it at every view's `Worker`.

import { evaluateCard } from 'web-core-wasm:card';

import type {
  BackgroundInitMessage,
  MainToBackgroundWorker,
} from '../runtime/protocol.ts';
import { createPageFrames, type PageFrames } from './page-frames.ts';

const scope = self as unknown as DedicatedWorkerGlobalScope;

Object.assign(scope, { nativeConsole: console });

const sharedObject = Object.create(null) as Record<PropertyKey, unknown>;
let cards = 0;
let report = (error: unknown): void => {
  console.error(error);
};

function workerFrames(): PageFrames {
  return {
    requestAnimationFrame: scope.requestAnimationFrame.bind(scope),
    cancelAnimationFrame: scope.cancelAnimationFrame.bind(scope),
  };
}

function cardScope(main: MessagePort): object {
  return {
    Promise,
    console,
    WebSocket,
    EventSource,
    setTimeout: scope.setTimeout.bind(scope),
    setInterval: scope.setInterval.bind(scope),
    clearTimeout: scope.clearTimeout.bind(scope),
    ...('requestAnimationFrame' in scope
      ? workerFrames()
      : createPageFrames(main)),
  };
}

function start(message: BackgroundInitMessage): void {
  const { reportThrown, startCard } = evaluateCard(cardScope(message.main));
  if (!message.grouped) report = reportThrown;
  startCard(String(cards), sharedObject, message);
  cards += 1;
}

function receive({ data }: MessageEvent<MainToBackgroundWorker>): void {
  if (data.type === 'close') scope.close();
  else start(data);
}

// A `SharedWorker` gets `connect` for each frame, the first at once.
scope.addEventListener('message', receive);
scope.addEventListener('connect', (event) => {
  const port = (event as MessageEvent).ports[0] as MessagePort;
  port.addEventListener('message', receive);
  port.start();
});

scope.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  event.preventDefault();
  report(event.reason);
});

scope.addEventListener('error', (event: ErrorEvent) => {
  event.preventDefault();
  report(event.error ?? event.message);
});
