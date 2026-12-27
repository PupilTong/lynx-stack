// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm:websocket` and `web-core-wasm:event-source` of the BTS Worker,
// in place of the shared modules, which build the two classes over connections
// a host holds for a realm that has neither. This Worker has the browser's own,
// which is what web-core's cards use, so both names stay bound to them and
// nothing is written over `web-core-wasm-internal:network`.
//
// Read as the built-ins are evaluated; no other module replaces the globals.

export const WebSocket: typeof globalThis.WebSocket = globalThis.WebSocket;
export const EventSource: typeof globalThis.EventSource =
  globalThis.EventSource;
