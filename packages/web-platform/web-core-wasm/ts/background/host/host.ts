// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm-internal:host` of a card's BTS realm: the
// members every worker realm is opened with (`native.d.ts`,
// `WebCoreWasmWorkerNative`'s note), for the built-ins of the `core`,
// `worker-thread` and `background-thread` layers. This Worker has no wasm
// and no document.
//
// Timers, frames and diagnostics are written over browser APIs; a synchronous
// load is answered from the background function bodies the engine sent, and so
// is `requestModule`, whose future settles at once then; any other script is
// asked of the main thread. `fetchResource` asks the engine, which installs the
// container and sends its bodies before it answers, so a `callLepusMethod` made
// after that finds the container there. A timing mark is inert: nothing
// observes this realm's pipelines in this delivery, so `markLoadTiming` answers
// `false`, and `observePerformance` keeps no observer. `docs/host-members.md`
// lists every member.
//
// Every entry into the realm the host makes reports what it threw as an
// uncaught exception of this Worker: to the main thread with web-core's
// `app-service.js` file name, and to the realm's `Worker` on the engine
// side as its `error` event.

import {
  createFrameDemand,
  createFutures,
  createLoads,
  createTimers,
  describe,
  type ModuleSources,
  loadModuleSync as loadFrom,
  natives,
  resolveModuleUrl as resolveFrom,
  requestModule as requestFrom,
  resolveUrl as resolveAgainst,
} from '../../shared/realm-host.ts';
import type { LoadedMessage } from '../../runtime/protocol.ts';
import { context, entries } from './context.ts';

/** Reports what the BTS threw, as an uncaught exception of this Worker. */
export function reportThrown(error: unknown): void {
  const { message, stack } = describe(error);
  context.toMain({
    type: 'scriptError',
    message,
    stack,
    fileName: 'app-service.js',
  });
  context.toEngine({
    kind: 'error',
    message,
    filename: '',
    lineno: 0,
    colno: 0,
  });
}

/** Runs one entry into the realm and reports what it threw. */
export function enter(run: () => void): void {
  if (context.closed) return;
  try {
    run();
  } catch (error) {
    reportThrown(error);
  }
}

/** The browser timers this card has armed, and whether each repeats. */
const armed = new Map<number, boolean>();

const timers = createTimers((id) => {
  if (armed.get(id) === false) armed.delete(id);
  enter(() => {
    entries().runTimer(id);
  });
});

const futures = createFutures((id, rejected, value) => {
  enter(() => {
    entries().settleFuture(id, rejected, value);
  });
});

const loads = createLoads((message) => {
  context.toMain(message);
});

const sources: ModuleSources = {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  compile: (parameters, body) => new Function(parameters, body),
  namespaces: context.namespaces,
  futures,
  loads,
  base: () => context.baseUrl,
  body: (url) => context.bodies.get(url),
};

/** The main thread's answer to a script this Worker asked for. */
export function loaded(message: LoadedMessage): void {
  loads.loaded(message);
}

/** The engine's answer to the `fetch` whose future is `id`. */
export function fetchAnswered(id: number, error: string | undefined): void {
  futures.settle(id, error === undefined ? { value: undefined } : { error });
}

const frameDemand = createFrameDemand((milliseconds) => {
  enter(() => {
    entries().beginFrame(milliseconds);
  });
});

export function requestScriptFrame(pending: boolean): void {
  frameDemand(pending && !context.closed);
}

export function setTimer(delayMilliseconds: number, repeats: boolean): number {
  // Code a disposed card left behind, a promise's for one, arms nothing.
  if (context.closed) return 0;
  const id = timers.setTimer(delayMilliseconds, repeats);
  armed.set(id, repeats);
  return id;
}

export function clearTimer(id: number): void {
  armed.delete(id);
  timers.clearTimer(id);
}

/** Clears the timers and the frame of a card that has ended. */
export function clearSchedule(): void {
  for (const id of armed.keys()) timers.clearTimer(id);
  armed.clear();
  frameDemand(false);
}

export function waitFuture(id: number, timeoutMs: number): boolean {
  return futures.waitFuture(id, timeoutMs);
}

export function takeFuture(id: number): unknown {
  return futures.takeFuture(id);
}

export function settleFuture(id: number): void {
  futures.settleFuture(id);
}

export function fetchResource(
  url: string,
  _lazyBundle?: boolean,
): number | true {
  if (!URL.canParse(url, context.baseUrl)) {
    return futures.settled({
      error: `\`${url}\` does not resolve against \`${context.baseUrl}\``,
    });
  }
  const resolved = resolveAgainst(url, context.baseUrl);
  if (context.fetched.has(resolved)) return true;
  const id = futures.pending();
  context.toEngine({ kind: 'fetch', id, url: resolved });
  return id;
}

export function resolveUrl(url: string): string {
  return resolveAgainst(url, context.baseUrl);
}

export function resolveModuleUrl(base: string, specifier: string): string {
  return resolveFrom(base, specifier, context.namespaces);
}

export function loadModuleSync(
  url: string,
  parameters: string,
): LoadedModuleSource {
  return loadFrom(url, parameters, sources);
}

export function requestModule(url: string): number {
  return requestFrom(url, sources);
}

export function reportScriptError(level: string, message: string): void {
  if (level === 'warn') {
    natives.console.warn(message);
    return;
  }
  context.toMain({
    type: 'scriptError',
    message,
    stack: undefined,
    fileName: 'app-service.js',
  });
}

export function logScriptMessage(level: string, message: string): void {
  const method = (natives.console as unknown as Record<string, unknown>)[level];
  if (typeof method === 'function') {
    Reflect.apply(method, natives.console, [message]);
  } else natives.console.log(message);
}

let pipelines = 0;

export function generatePipelineId(): number {
  pipelines += 1;
  return pipelines;
}

export function onPipelineStart(
  _id: number,
  _origin: string,
  _dsl: string,
  _stage: string,
  _needTimestamps: 0 | 1,
): void {}

export function markPipelineTiming(_id: number, _key: string): void {}

export function bindPipelineTimingFlag(_id: number, _flag: string): void {}

export function markLoadTiming(
  _key: string,
  _url?: string,
): boolean | undefined {
  return false;
}

export function observePerformance(
  _on: 0 | 1,
  _paint: 0 | 1,
  _resource: 0 | 1,
): void {}

export function takePerformanceEntries(): string {
  return '';
}
