// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm:diagnostics` of both script realms, in place of the module of
// that name in `ts/builtins`, whose `console` joins its arguments into one
// string because its host member takes text. A realm of this package has a
// console of its own, so the card's `console` is that one and an argument
// reaches it as the value the card passed.
//
// The main-thread script logs to the console of its frame's realm, as
// web-core's does, and the background script to its Worker's.
//
// The rest of the module is the shared one's.

import { printable, reportError } from 'web-core-wasm:diagnostics';

import { natives } from './realm-host.ts';

export { printable, reportError };

/** The realm's console, which the built-ins and every card body read at the call. */
export let console: Console = natives.console;

/** Replaces the console card bodies are handed, as web-core's `LynxConsoleModule` does. */
export function useConsole(replacement: Console): void {
  console = replacement;
}
