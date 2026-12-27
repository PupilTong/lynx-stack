// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The BTS host modules checked against the contract the built-ins are written
// against: the declarations of `web-core-wasm-internal:worker` and
// `web-core-wasm-internal:native-modules` in `ts/builtins/native.d.ts`, and the
// members of `web-core-wasm-internal:host` a worker realm is opened with. A
// missing member or a different signature fails `pnpm test:type`.

import type * as Host from 'web-core-wasm-internal:host';
import type * as NativeModules from 'web-core-wasm-internal:native-modules';
import type * as Worker from 'web-core-wasm-internal:worker';

import * as host from './host.ts';
import * as nativeModules from './native-modules.ts';
import * as worker from './worker.ts';

type WorkerRealmHost = Pick<
  typeof Host,
  | 'requestScriptFrame'
  | 'setTimer'
  | 'clearTimer'
  | 'waitFuture'
  | 'takeFuture'
  | 'settleFuture'
  | 'fetchResource'
  | 'resolveUrl'
  | 'resolveModuleUrl'
  | 'loadModuleSync'
  | 'requestModule'
  | 'reportScriptError'
  | 'logScriptMessage'
  | 'generatePipelineId'
  | 'onPipelineStart'
  | 'markPipelineTiming'
  | 'bindPipelineTimingFlag'
  | 'markLoadTiming'
  | 'observePerformance'
  | 'takePerformanceEntries'
>;

export const hostContract: WorkerRealmHost = host;
export const workerContract: typeof Worker = worker;
export const nativeModulesContract: typeof NativeModules = nativeModules;
