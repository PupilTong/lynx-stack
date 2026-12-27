// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Imported for their effects, first: the BTS's global scope, its timers, its
// `AbortController` and its `WebSocket` and `EventSource` come from these
// imports of its own. The engine installs none of them in any worker realm,
// so `self`, `name`, `postMessage`, `onmessage`, `setTimeout`,
// `AbortController`, `WebSocket` and the rest exist in the BTS realm because
// this module imports them, and they are in place before anything imported
// after them is evaluated.
import 'web-core-wasm:worker';
import 'web-core-wasm:timers';
import 'web-core-wasm:abort';
import 'web-core-wasm:websocket';
import 'web-core-wasm:event-source';
import { __WebCoreWasmStartBTS } from 'web-core-wasm:bts-runtime';

// The `web-core-wasm:bts` ESM: the BTS bootstrap, registered on the group's
// worker runtime. The BTS is the worker whose URL is `web-core-wasm:bts`, and a
// worker's root module is the module at its URL: the one-line
// `web-core-wasm:bts`, which imports `web-core-wasm:background-thread`, the
// bundle that holds this module, so this module runs as the BTS realm's root
// module is evaluated.
//
// It loads nothing itself. It hands `web-core-wasm:bts-runtime` the function
// that loads the view's BTS entry, and the runtime calls it when the `start`
// message the main thread posts after its render arrives, with the first
// `initialize` message, which has supplied the page data, the screen and the
// native modules. So the evaluation of this module, and with it the BTS's boot,
// finishes without waiting for anything: the host delivers no posted message to
// a worker whose root module has not finished, and `initialize` is one of them.
//
// Before the entry, it imports the BTS ES modules of the native modules the
// view flagged to be imported before an entry — `lynx:<name>` — one after
// another, each awaited, in the order the view was given its modules. A
// rejection is the entry's: the entry is not imported, and the runtime reports
// it as it reports the entry's own. They are imported whether or not the view
// named an entry.
//
// The entry itself is the runtime's to evaluate (`evaluate`), because the
// messages the main thread sent while it loaded are delivered right after its
// evaluation, before any job it queued.
//
// The entry URL is the one `initialize` carries: the view's
// `background_entry`, already an absolute URL, which the MTS realm posts as
// boot connects the BTS. A view that named none posts `undefined`, and
// nothing is imported; a worker at another URL that imports this module is
// posted no `initialize` at all.

__WebCoreWasmStartBTS(async ({ entry }, importBeforeEntry, evaluate) => {
  for (const specifier of importBeforeEntry) await import(specifier);
  if (entry !== undefined) await evaluate(entry);
});
