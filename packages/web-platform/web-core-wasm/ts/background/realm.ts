// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The BTS realm: the BTS Worker's global, running the built-ins of
// `ts/builtins`'s `core`, `worker-thread` and `background-thread` layers, in
// the order of `bundles.json`. Evaluating the `background-thread` layer runs
// `web-core-wasm:bts`, this package's (`bts.ts`): it installs the worker scope,
// timers and the runtime, and arms the runtime for the `initialize` and `start`
// messages the main-thread realm posts.
//
// The module then hands the host the realm's entry points: the timer and
// frame callbacks and `web-core-wasm:worker`'s message delivery.

import { bundles, modules } from 'web-core-wasm:builtins';

import { namespacesOf } from '../shared/realm-host.ts';
import { context } from './host/context.ts';
import * as host from './host/host.ts';
import * as nativeModules from './host/native-modules.ts';
import * as worker from './host/worker.ts';

for (
  const [name, namespace] of namespacesOf(modules, bundles, {
    'web-core-wasm-internal:host': host,
    'web-core-wasm-internal:worker': worker,
    'web-core-wasm-internal:native-modules': nativeModules,
  })
) {
  context.namespaces.set(name, namespace);
}

type Exported = (...args: never[]) => unknown;

function exported<T extends Exported>(module: string, name: string): T {
  const value = context.namespaces.get(module)?.[name];
  if (typeof value !== 'function') {
    throw new Error(`the built-in ${module} has no function ${name}`);
  }
  return value as T;
}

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
  deliverMessage: exported<(data: unknown) => void>(
    'web-core-wasm:worker',
    '__WebCoreWasmDeliverWorkerMessage',
  ),
};
