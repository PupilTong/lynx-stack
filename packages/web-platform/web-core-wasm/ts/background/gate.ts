// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Values that arrive before their receiver exists, kept in order and handed
// over when it does: what web-core's `Rpc` does for a message whose handler
// is not registered yet. The element's calls (`sendNativeModuleEvent`,
// `sendDevtoolEvent`) can arrive while the card's modules are still loading.

export class Gate<T> {
  #waiting: T[] = [];
  #receive: ((value: T) => void) | undefined;

  deliver(value: T): void {
    if (this.#receive === undefined) this.#waiting.push(value);
    else this.#receive(value);
  }

  open(receive: (value: T) => void): void {
    this.#receive = receive;
    for (const value of this.#waiting.splice(0)) receive(value);
  }
}
