// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm-internal:native-modules` of the main-thread realm. The realm
// has no `NativeModules` (`web-core-wasm:runtime` exports `undefined` for it,
// as native's main thread has none), so nothing it runs calls this member; a
// call is refused with an error naming it.

export function invokeNativeModule(
  _call: number,
  module: string,
  method: string,
  _args: string,
  _callbacks: string,
): void {
  throw new Error(
    `web-core-wasm-internal:native-modules.invokeNativeModule: the main-thread realm has no NativeModules (${module}.${method})`,
  );
}
