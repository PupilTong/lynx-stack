// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The shared-data observers one card registered
// (`lynx.registerSharedDataObserver`), taken back when the card ends.
//
// The observer list is one per Worker, on the object its cards share, and the
// shared built-ins, which keep it, do not know which card an observer is
// from. An observer left there would go on running a card that is gone and
// keep it in memory. web-core leaves it. The shared data itself stays.

/** Wraps `lynx`'s registration and answers what removes the card's observers. */
export function trackSharedDataObservers(
  lynx: { registerSharedDataObserver(observer: unknown): void },
  sharedObject: { sharedDataObservers?: unknown[] },
): () => void {
  const registered = new Set<unknown>();
  const register = lynx.registerSharedDataObserver;
  lynx.registerSharedDataObserver = (observer) => {
    // One that is there already is not added again: it is whose it was.
    if (sharedObject.sharedDataObservers?.includes(observer) !== true) {
      registered.add(observer);
    }
    register(observer);
  };
  return () => {
    const observers = sharedObject.sharedDataObservers;
    if (observers === undefined) return;
    observers.splice(
      0,
      Infinity,
      ...observers.filter((observer) => !registered.has(observer)),
    );
  };
}
