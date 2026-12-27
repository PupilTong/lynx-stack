// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The modules the page gives the card, as web-core builds them in its
// background Worker: `nativeModulesMap`
// (`background-apis/createNativeModules.ts`) and `napiModulesMap`
// (`background-apis/createNapiLoader.ts`). Each URL is imported here, in
// the card's own thread, and its factory is called with the module object, a
// function that calls the element's hook, and a context or, for a NAPI
// module, a function that adds a listener. An argument and an
// answer are the values themselves, copied by structured clone, and a
// callback stays in this Worker, which is why the modules are not the shared
// built-ins' `callNativeModule`, whose arguments are JSON text.
//
// A hook of the page that throws is logged by the main thread and rejects
// the call here with `undefined`, as web-core's `Rpc` does; `bridge.call`
// then never calls back.

import type {
  ModuleAnswerMessage,
  ModuleCallMessage,
  NativeModuleEvent,
} from '../runtime/protocol.ts';
import { natives } from '../shared/realm-host.ts';
import type { Gate } from './gate.ts';

type Factory = (...args: unknown[]) => unknown;

/** The calls one card has made to its element and not heard back from. */
export interface ModuleCalls {
  call(
    kind: ModuleCallMessage['kind'],
    name: string,
    data: unknown,
    module: string,
  ): Promise<unknown>;
  answered(message: ModuleAnswerMessage): void;
}

export function createModuleCalls(
  post: (message: ModuleCallMessage) => void,
): ModuleCalls {
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (reason: unknown) => void }
  >();
  let next = 1;
  return {
    call(kind, name, data, module) {
      return new Promise((resolve, reject) => {
        const id = next;
        next += 1;
        post({ type: 'moduleCall', kind, id, name, data, module });
        waiting.set(id, { resolve, reject });
      });
    },
    answered({ id, failed, value }) {
      const call = waiting.get(id);
      waiting.delete(id);
      if (failed) call?.reject(undefined);
      else call?.resolve(value);
    },
  };
}

/** Imports each URL of `map` and calls its default export, when it has one. */
async function build(
  map: Record<string, string>,
  use: (name: string, factory: Factory | undefined) => void,
): Promise<void> {
  await Promise.all(
    Object.entries(map).map(async ([name, url]) => {
      const { default: factory } = (await import(url)) as { default?: Factory };
      use(name, factory);
    }),
  );
}

/**
 * Fills `modules`, the object card code reads as `NativeModules`: web-core's
 * `bridge` and `LynxExposureModule`, then the page's modules, which replace a
 * built-in one of the same name. A factory gets `modules` itself, which is
 * empty of the others until every module is built. `events` is opened last.
 * `report` is given what a callback of `bridge.call` throws.
 */
export async function fillNativeModules(
  modules: Record<string, unknown>,
  exposure: {
    resumeExposure(): void;
    stopExposure(options: { sendEvent: boolean }): void;
  },
  calls: ModuleCalls,
  events: Gate<NativeModuleEvent>,
  map: Record<string, string>,
  initData: Record<string, unknown> | undefined,
  report: (error: unknown) => void,
): Promise<void> {
  const built: Record<string, unknown> = {};
  const handlers = new Map<string, (data: unknown) => void>();
  await build(map, (name, factory) => {
    built[name] = factory?.(
      modules,
      (method: string, data: unknown) =>
        calls.call('native', method, data, name),
      {
        initData: initData?.[name],
        setEventHandler: (handler: ((data: unknown) => void) | undefined) => {
          if (handler) handlers.set(name, handler);
          else handlers.delete(name);
        },
      },
    );
  });
  Object.assign(modules, {
    bridge: {
      call(
        name: string,
        data: unknown,
        callback: (value: unknown) => void,
      ): void {
        calls
          .call('native', name, data, 'bridge')
          .then(callback)
          .catch((error: unknown) => {
            // `undefined` is the element's hook, which the main thread logged.
            if (error !== undefined) report(error);
          });
      },
    },
    LynxExposureModule: {
      resumeExposure(): void {
        exposure.resumeExposure();
      },
      stopExposure(options: { sendEvent?: boolean }): void {
        exposure.stopExposure({ sendEvent: options.sendEvent ?? true });
      },
    },
    ...built,
  });
  events.open(({ module, data }) => {
    try {
      handlers.get(module)?.(data);
    } catch (error) {
      natives.console.error(error);
    }
  });
}

/** What `globalThis['napiLoaderOnRT' + id]` holds. */
export interface NapiLoader {
  load(name: string): unknown;
}

/**
 * Builds the modules of `napiModulesMap`. `events` is opened at once, as
 * web-core registers its handler. `report` is given what a listener throws.
 */
export async function createNapiLoader(
  calls: ModuleCalls,
  events: Gate<unknown>,
  map: Record<string, string>,
  report: (error: unknown) => void,
): Promise<NapiLoader> {
  const modules: Record<string, unknown> = {};
  const listeners = new Set<(data: unknown) => void>();
  events.open((data) => {
    for (const listener of listeners) {
      try {
        listener(data);
      } catch (error) {
        report(error);
      }
    }
  });
  await build(map, (name, factory) => {
    modules[name] = factory?.(
      modules,
      (method: string, data: unknown) => calls.call('napi', method, data, name),
      (listener: (data: unknown) => void) => {
        listeners.add(listener);
      },
    );
  });
  return {
    load(name) {
      return modules[name];
    },
  };
}

/** Publishes a card's loader to the Worker's global, and answers what takes it away again. */
export function publishNapiLoader(id: string, loader: NapiLoader): () => void {
  const name = `napiLoaderOnRT${id}`;
  const scope = self as unknown as Record<string, unknown>;
  scope[name] = loader;
  return () => {
    delete scope[name];
  };
}
