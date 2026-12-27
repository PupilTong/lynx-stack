// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The `web-core-wasm:intersection-observer-module` ESM: the background thread's
// half of `lynx.createIntersectionObserver`. It imports nothing, so a test
// and any realm can load it.
//
// `createIntersectionObserverModule` is web-core's built-in
// `NativeModules.IntersectionObserverModule`
// (`background-apis/createIntersectionObserverModule.ts`): each of its six
// methods fills web-core's defaults and hands one command to `post`, which
// the BTS runtime sends to its main thread, where
// `web-core-wasm:intersection-observer` runs it.
//
// `IntersectionObserverManager` and `IntersectionObserver` are lynx-core's
// classes (`src/modules/nativeModules/intersectionObserver.ts`). web-core
// runs lynx-core on its background thread and this engine does not, so they
// are ported here as lynx-core has them: the manager reads the module out of
// `NativeModules` at each creation, so a page's module of the same name
// serves the observers created once it is installed; observer ids start at 0
// and are never reused; a callback id is the index of its `observe` call,
// which is made whether or not anything will match; and `disconnect` leaves
// `null` in the manager's slot.
//
// The command and payload types are the main thread's contract as well:
// `web-core-wasm:intersection-observer` imports them as types only.

/** A side's margin: a number of pixels, or web-core's `"<n>px"`/`"<n>%"`. */
export interface IntersectionObserverMargins {
  left?: number | string;
  right?: number | string;
  top?: number | string;
  bottom?: number | string;
}

export interface IntersectionObserverOptions {
  thresholds?: number[];
  initialRatio?: number;
  observeAll?: boolean;
}

export interface IntersectionObserverRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** What an observer's callback receives: web-core's entry. */
export interface IntersectionObserverPayload {
  relativeRect: IntersectionObserverRect;
  boundingClientRect: IntersectionObserverRect;
  intersectionRect: IntersectionObserverRect;
  intersectionRatio: number;
  isIntersecting: boolean;
  time: number;
  observerId: string;
}

/** One module call, as the main thread receives it: web-core's command. */
export type IntersectionObserverCommand =
  | {
    type: 'create';
    observerId: number;
    componentId: string;
    options: IntersectionObserverOptions;
  }
  | {
    type: 'relativeTo';
    observerId: number;
    selector: string;
    margins: IntersectionObserverMargins;
  }
  | {
    type: 'relativeToViewport' | 'relativeToScreen';
    observerId: number;
    margins: IntersectionObserverMargins;
  }
  | {
    type: 'observe';
    observerId: number;
    selector: string;
    callbackId: number;
  }
  | { type: 'disconnect'; observerId: number };

export interface IntersectionObserverModule {
  createIntersectionObserver(
    observerId: number,
    componentId: string,
    options?: IntersectionObserverOptions,
  ): void;
  relativeTo(
    observerId: number,
    selector: string,
    margins?: IntersectionObserverMargins,
  ): void;
  relativeToViewport(
    observerId: number,
    margins?: IntersectionObserverMargins,
  ): void;
  relativeToScreen(
    observerId: number,
    margins?: IntersectionObserverMargins,
  ): void;
  observe(observerId: number, selector: string, callbackId: number): void;
  disconnect(observerId: number): void;
}

function defaultMargins(): IntersectionObserverMargins {
  return { left: 0, right: 0, top: 0, bottom: 0 };
}

export function createIntersectionObserverModule(
  post: (command: IntersectionObserverCommand) => void,
): IntersectionObserverModule {
  return {
    createIntersectionObserver(observerId, componentId, options) {
      post({
        type: 'create',
        observerId,
        componentId,
        options: {
          thresholds: options?.thresholds ?? [0],
          initialRatio: options?.initialRatio ?? 0,
          observeAll: options?.observeAll ?? false,
        },
      });
    },
    relativeTo(observerId, selector, margins) {
      post({
        type: 'relativeTo',
        observerId,
        selector,
        margins: { ...defaultMargins(), ...margins },
      });
    },
    relativeToViewport(observerId, margins) {
      post({
        type: 'relativeToViewport',
        observerId,
        margins: { ...defaultMargins(), ...margins },
      });
    },
    relativeToScreen(observerId, margins) {
      post({
        type: 'relativeToScreen',
        observerId,
        margins: { ...defaultMargins(), ...margins },
      });
    },
    observe(observerId, selector, callbackId) {
      post({ type: 'observe', observerId, selector, callbackId });
    },
    disconnect(observerId) {
      post({ type: 'disconnect', observerId });
    },
  };
}

type ObservationCallback = (data: unknown) => void;

class IntersectionObservationTarget {
  readonly _selector: string;
  readonly _callback: ObservationCallback;

  constructor(selector: string, callback: ObservationCallback) {
    this._selector = selector;
    this._callback = callback;
  }

  invokeCallback(data: unknown): void {
    this._callback(data);
  }
}

export class IntersectionObserver {
  readonly _id: number;
  readonly _intersectionObserverModule: IntersectionObserverModule;
  readonly _manager: IntersectionObserverManager;
  readonly _observationTargets: IntersectionObservationTarget[];
  readonly _defaultMargins: IntersectionObserverMargins;

  constructor(
    id: number,
    intersectionObserverModule: IntersectionObserverModule,
    manager: IntersectionObserverManager,
  ) {
    this._id = id;
    this._intersectionObserverModule = intersectionObserverModule;
    this._manager = manager;
    this._observationTargets = [];
    this._defaultMargins = defaultMargins();
  }

  relativeTo(
    selector: string,
    margins?: IntersectionObserverMargins,
  ): IntersectionObserver {
    this._intersectionObserverModule.relativeTo(
      this._id,
      selector,
      margins || this._defaultMargins,
    );
    return this;
  }

  relativeToViewport(
    margins?: IntersectionObserverMargins,
  ): IntersectionObserver {
    this._intersectionObserverModule.relativeToViewport(
      this._id,
      margins || this._defaultMargins,
    );
    return this;
  }

  relativeToScreen(
    margins?: IntersectionObserverMargins,
  ): IntersectionObserver {
    this._intersectionObserverModule.relativeToScreen(
      this._id,
      margins || this._defaultMargins,
    );
    return this;
  }

  observe(selector: string, callback: ObservationCallback): void {
    this._observationTargets.push(
      new IntersectionObservationTarget(selector, callback),
    );
    this._intersectionObserverModule.observe(
      this._id,
      selector,
      this._observationTargets.length - 1,
    );
  }

  disconnect(): void {
    this._intersectionObserverModule.disconnect(this._id);
    this._manager.removeObserver(this._id);
  }

  invokeCallback(callbackId: number, data: unknown): void {
    if (callbackId < this._observationTargets.length) {
      this._observationTargets[callbackId]!.invokeCallback(data);
    }
  }
}

export class IntersectionObserverManager {
  readonly _nativeModules: Record<string, object>;
  _observerId: number;
  readonly _observers: Record<number, IntersectionObserver | null>;
  readonly _defaultOptions: IntersectionObserverOptions;

  constructor(nativeModules: Record<string, object>) {
    this._nativeModules = nativeModules;
    this._observerId = 0;
    this._observers = {};
    this._defaultOptions = {
      thresholds: [0],
      initialRatio: 0,
      observeAll: false,
    };
  }

  createIntersectionObserver(
    componentId: string,
    options?: IntersectionObserverOptions,
  ): IntersectionObserver {
    const intersectionObserverModule = this
      ._nativeModules[
        'IntersectionObserverModule'
      ] as IntersectionObserverModule;
    const observer = new IntersectionObserver(
      this._observerId,
      intersectionObserverModule,
      this,
    );
    this._observers[this._observerId] = observer;
    intersectionObserverModule.createIntersectionObserver(
      this._observerId,
      componentId,
      options || this._defaultOptions,
    );
    this._observerId++;
    return observer;
  }

  getObserver(observerId: number): IntersectionObserver | null | undefined {
    return this._observers[observerId];
  }

  removeObserver(observerId: number): void {
    this._observers[observerId] = null;
  }
}
