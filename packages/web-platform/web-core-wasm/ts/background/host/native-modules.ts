// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm-internal:native-modules` of the BTS realm. The realm's
// `NativeModules` are functions of this Worker (`../modules.ts`), so the
// module table the main-thread realm posts is empty and no call comes here.

export function invokeNativeModule(
  _call: number,
  module: string,
  method: string,
  _args: string,
  _callbacks: string,
): void {
  throw new Error(
    `web-core-wasm-internal:native-modules.invokeNativeModule: the module table is empty (${module}.${method})`,
  );
}
