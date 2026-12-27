// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The engine realm's host modules checked against the contract the built-ins
// are written against: every member of `web-core-wasm-internal:host` and
// `web-core-wasm-internal:native-modules` that `ts/builtins/native.d.ts`
// declares. A missing member or a different signature fails `pnpm test:type`.

import type * as Host from 'web-core-wasm-internal:host';
import type * as NativeModules from 'web-core-wasm-internal:native-modules';

import * as host from './host.ts';
import * as nativeModules from './native-modules.ts';

export const hostContract: typeof Host = host;
export const nativeModulesContract: typeof NativeModules = nativeModules;
