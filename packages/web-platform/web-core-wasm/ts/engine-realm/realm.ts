// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The main-thread script realm: the global of the view's hidden frame, running
// the built-ins of `ts/builtins`'s `core` and `main-thread` layers.
//
// The program imports this module once the card's startup strings are in the
// host's context, since evaluating the built-ins reads them; the build
// (`scripts/build-programs.ts`) evaluates the layers in the order of
// `bundles.json`. The module then hands the host the realm's entry points,
// which it calls by name: the timer and frame callbacks,
// `__WebCoreWasmDispatchEvent`, `__WebCoreWasmIntersections` and the `Worker`
// class's event delivery.
//
// The shared `lynx` object has no `module`, since the modules are a property of
// the `<lynx-view>` element. This module adds web-core's: it returns the
// page's own object, whose `invoke` runs inside the card's call.
//
// Boot is a text the engine writes (`Engine.bootText`,
// `web-core-engine/src/lynx/page/script.rs`). It runs as the body of an async
// function with `require` and `exports`: `require` answers a built-in's
// namespace, or a bundle's, by engine name. The card's entry is a function body
// the realm loads through `loadModuleSync` (`__WebCoreWasmRunEntry`); the
// bundle's bytes are already in the engine, so the entry is answered as soon as
// boot asks, and `__WebCoreWasmInitEntry` names the card right after boot
// starts.

import { bundles, modules } from 'web-core-wasm:builtins';

import { namespacesOf } from '../shared/realm-host.ts';
import { compileAsyncFunction } from './compile.ts';
import { context } from './host/context.ts';
import * as host from './host/host.ts';
import { namespaces } from './host/namespaces.ts';
import * as nativeModules from './host/native-modules.ts';

for (
  const [name, namespace] of namespacesOf(modules, bundles, {
    'web-core-wasm-internal:host': host,
    'web-core-wasm-internal:native-modules': nativeModules,
  })
) {
  namespaces.set(name, namespace);
}

type Exported = (...args: never[]) => unknown;

function exported<T extends Exported>(module: string, name: string): T {
  const value = namespaces.get(module)?.[name];
  if (typeof value !== 'function') {
    throw new Error(`the built-in ${module} has no function ${name}`);
  }
  return value as T;
}

const runtime = (name: string): (...args: unknown[]) => unknown =>
  exported('web-core-wasm:runtime', name);

context.entries = {
  runTimer: exported<(id: number) => void>(
    'web-core-wasm:timers',
    '__WebCoreWasmRunTimer',
  ),
  settleFuture: exported<
    (id: number, rejected: boolean, value: unknown) => void
  >('web-core-wasm:future', '__WebCoreWasmSettleFuture'),
  beginFrame: exported<(milliseconds: number) => void>(
    'web-core-wasm:animation-frame',
    '__WebCoreWasmBeginFrame',
  ),
  dispatchEvent: exported<(...args: unknown[]) => unknown>(
    'web-core-wasm:element',
    '__WebCoreWasmDispatchEvent',
  ),
  intersections: exported<(observer: number, entries: ArrayBuffer) => void>(
    'web-core-wasm:intersection-observer',
    '__WebCoreWasmIntersections',
  ),
  deliverWorkerEvent: exported<
    (
      key: number,
      kind: string,
      data: unknown,
      filename: string,
      lineno: number,
      colno: number,
    ) => void
  >(
    'web-core-wasm-internal',
    '__WebCoreWasmDispatchWorkerEvent',
  ),
};

Object.assign(namespaces.get('web-core-wasm:runtime')!['lynx'] as object, {
  module: (name: string): unknown => context.mainThreadModule(name),
});

function requireBuiltin(name: string): Record<string, unknown> {
  const namespace = namespaces.get(name);
  if (namespace === undefined) {
    throw new TypeError(`\`${name}\` is not a module of the main-thread realm`);
  }
  return namespace;
}

type AsyncBody = (
  requireModule: typeof requireBuiltin,
  exports: Record<string, unknown>,
) => Promise<void>;

/** Runs the boot text; settles when boot has rendered and flushed its first screen. */
export async function boot(text: string): Promise<void> {
  const body = compileAsyncFunction(
    'require, exports',
    `${text}\n//# sourceURL=web-core-wasm:boot`,
  ) as AsyncBody;
  const done = body(requireBuiltin, {});
  runtime('__WebCoreWasmInitEntry')(context.cardUrl);
  await done;
}

export function updateData(
  data: unknown,
  processorName: string | undefined,
): void {
  host.enter(() => {
    runtime('__WebCoreWasmUpdateData')(
      JSON.stringify(data ?? {}),
      processorName ?? '',
      false,
    );
  });
}

export function updateGlobalProps(data: unknown): void {
  host.enter(() => {
    runtime('__WebCoreWasmUpdateGlobalProps')(JSON.stringify(data ?? {}));
  });
}

export function sendGlobalEvent(name: string, params: unknown[]): void {
  host.enter(() => {
    runtime('__WebCoreWasmSendGlobalEvent')(name, JSON.stringify(params));
  });
}

/** The realm's disposal, which settles once its BTS has acknowledged its own. */
export async function dispose(): Promise<void> {
  await runtime('__WebCoreWasmDispose')();
}
