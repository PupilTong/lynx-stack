// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The one place a realm's `SystemInfo` is built, preloaded as the
// `web-core-wasm:system-info` ESM in both realms, so the MTS and the BTS cannot
// report different runtime constants.
//
// `platform`, `runtimeType` and `lynxSdkVersion` name the runtime this engine
// is: the selected runtime target, independent of the minimum SDK a card was
// compiled for. The screen members come from the page: the MTS realm
// passes the numbers its boot text was written with, and the BTS passes the
// MTS realm's whole `SystemInfo`, which the `initialize` message carries.

/**
 * A frozen `SystemInfo`: the three runtime constants, then the members of
 * `screen` — `pixelRatio`, `pixelWidth` and `pixelHeight` as a view's realm
 * passes them, or another realm's whole `SystemInfo`, whose constants are
 * these — over them. Without a screen it is the constants alone.
 */
export function createSystemInfo(
  screen?: Record<string, unknown>,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    platform: 'headless',
    runtimeType: 'browser',
    lynxSdkVersion: '4.1.0',
    ...screen,
  });
}
