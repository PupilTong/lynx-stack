// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The module `scripts/build-programs.ts` writes for each card program from
// `ts/builtins/bundles.json`: every built-in of the program's
// layers, imported in the order of `bundles.json`.

declare module 'web-core-wasm:builtins' {
  /** Each built-in module's namespace, by engine name. */
  export const modules: Readonly<Record<string, Record<string, unknown>>>;
  /** Each bundle of the program, with the engine names of its modules, in evaluation order. */
  export const bundles: Readonly<Record<string, readonly string[]>>;
}

// The shared modules this package's own replacements of them import from.

declare module 'web-core-wasm:diagnostics' {
  export function printable(value: unknown): string;
  export function reportError(
    error?: unknown,
    options?: { level?: string },
  ): void;
}

declare module 'web-core-wasm:worker' {}
declare module 'web-core-wasm:timers' {}
declare module 'web-core-wasm:abort' {}
declare module 'web-core-wasm:websocket' {}
declare module 'web-core-wasm:event-source' {}

declare module 'web-core-wasm:bts-runtime' {
  /** The object card code reads as `NativeModules`. */
  export const NativeModules: Record<string, unknown>;
  export const globDynamicComponentEntry: string;
  export const lynx: {
    SystemInfo: unknown;
    registerSharedDataObserver(observer: unknown): void;
    stopExposure(options?: { sendEvent?: boolean }): void;
    resumeExposure(): void;
    getNativeApp(): object;
    getApp(): {
      GlobalEventEmitter: { emit(name: string, args: unknown[]): void };
    };
  };
  /** Calls `loadEntry` once the main-thread script has rendered; `evaluate` runs the entry. */
  export function __WebCoreWasmStartBTS(
    loadEntry: (
      options: { entry?: string },
      importBeforeEntry: readonly string[],
      evaluate: (url: string) => Promise<void>,
    ) => Promise<unknown>,
  ): void;
}

declare module 'web-core-wasm:event-target' {
  /** Sets what the realm does with an exception a listener or a frame callback threw. */
  export function installExceptionReporter(
    report: (error: unknown) => void,
  ): void;
}

declare module 'web-core-wasm:cross-thread-context' {
  interface ContextEvent {
    type: string;
    data?: unknown;
  }
  export function createCrossThreadContext(origin?: string): {
    /** Sends what the card dispatches from now on, and what it dispatched before. */
    connect(send: (event: ContextEvent) => void): void;
    /** Runs the card's listeners. */
    receive(event: ContextEvent): void;
  };
}
