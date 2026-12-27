// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Lynx's JS GlobalEventEmitter is an argument-list bus, separate from
// ContextProxy and DOM EventTarget. Native reference:
// lynx/js_libraries/lynx-core/src/modules/event/eventEmitter.ts.
//
// One addition neither reference has: an event the
// main thread sends while no listener hears its name is kept, and emitted to
// the listeners of the first `addListener` for that name. A ReactLynx card
// registers its listeners in `useEffect`, after hydration, so without it the
// first `exposure` list could arrive before the card listened and be lost.

/** At most this many main-thread events are kept per name; the oldest goes first. */
const KEPT_PER_NAME = 64;

export class GlobalEventEmitter {
  #events = new Map<
    string,
    { listener: (...args: unknown[]) => void; context: object | undefined }[]
  >();
  #kept = new Map<string, unknown[][]>();
  #replaying = new Map<string, unknown[][]>();

  /**
   * Emits an event the main thread sent, or keeps it while no listener hears
   * its name. Events of a name whose kept events are being replayed queue
   * behind them, so the listeners hear the main thread's order.
   */
  static emitOrKeep(
    emitter: GlobalEventEmitter,
    name: string,
    args: unknown[],
  ) {
    const replaying = emitter.#replaying.get(name);
    if (replaying) {
      replaying.push(args);
    } else if (emitter.#events.get(name)?.length) {
      emitter.emit(name, args);
    } else {
      const kept = emitter.#kept.get(name);
      if (!kept) emitter.#kept.set(name, [args]);
      else if (kept.push(args) > KEPT_PER_NAME) kept.shift();
    }
  }

  addListener(
    name: string,
    listener: (...args: unknown[]) => void,
    context?: object,
  ) {
    const listeners = this.#events.get(name);
    const registration = { listener, context };
    if (listeners) listeners.push(registration);
    else this.#events.set(name, [registration]);
    const kept = this.#kept.get(name);
    if (kept && !this.#replaying.has(name)) {
      // In a job of its own, so every listener the caller registers in this
      // turn hears them, and none hears an event inside `addListener`.
      this.#kept.delete(name);
      this.#replaying.set(name, kept);
      void Promise.resolve().then(() => this.#replay(name));
    }
  }

  #replay(name: string) {
    const queue = this.#replaying.get(name) ?? [];
    try {
      for (let args = queue.shift(); args; args = queue.shift()) {
        this.emit(name, args);
      }
    } finally {
      this.#replaying.delete(name);
    }
  }

  removeListener(name: string, listener: (...args: unknown[]) => void) {
    if (typeof listener !== 'function') {
      throw new Error('removeListener only takes instances of Function');
    }
    const listeners = this.#events.get(name);
    const index = listeners?.findIndex(item => item.listener === listener)
      ?? -1;
    if (listeners && index !== -1) listeners.splice(index, 1);
  }

  emit(name: string, args: unknown[]) {
    // Native deliberately iterates the live array: splice during a listener
    // affects the remaining walk. A thrown listener ends this emission.
    this.#events.get(name)?.forEach(({ listener, context }) => {
      if (typeof listener === 'function') listener.apply(context || this, args);
    });
  }

  trigger(name: string, payload: unknown) {
    const listeners = this.#events.get(name);
    if (listeners) {
      if (typeof payload === 'string') payload = JSON.parse(payload);
      listeners.forEach(({ listener, context }) => {
        if (typeof listener === 'function') {
          listener.call(context || this, payload);
        }
      });
    }
  }

  removeAllListeners(name?: string) {
    if (typeof name === 'string') this.#events.delete(name);
    else this.#events = new Map();
  }

  toggle(name: string, ...args: unknown[]) {
    this.emit(name, args);
  }
}
