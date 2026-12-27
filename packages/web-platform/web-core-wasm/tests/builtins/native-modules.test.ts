// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  rstest,
} from '@rstest/core';
import * as eventTarget from '../../ts/builtins/event-target.ts';
import * as crossThreadContext from '../../ts/builtins/cross-thread-context.ts';
import type * as btsRuntime from '../../ts/builtins/background-thread-runtime.ts';
import type * as workerRuntime from '../../ts/builtins/worker-runtime.ts';
import type * as nativeModulesRuntime from '../../ts/builtins/native-modules.ts';
import * as selectorQuery from '../../ts/builtins/selector-query.ts';
import * as lynxModules from '../../ts/builtins/lynx-modules.ts';
import * as globalEventEmitter from '../../ts/builtins/global-event-emitter.ts';

// The transport, `web-core-wasm:native-modules`, is the module under test here,
// so it is loaded rather than mocked; only the host functions below it are
// stood in for.
const invokeNativeModule = rstest.fn();
rstest.mockRequire('web-core-wasm-internal:worker', () => ({
  postWorkerMessage: rstest.fn(),
  closeWorker: rstest.fn(),
  workerName: () => '',
  sharedObject: Object.create(null),
}));
rstest.mockRequire(
  'web-core-wasm-internal:native-modules',
  () => ({ invokeNativeModule }),
);
import * as record from '../../ts/builtins/record.ts';
rstest.mockRequire('web-core-wasm:record', () => record);
rstest.mockRequire('web-core-wasm:lynx-modules', () => lynxModules);
import * as sectionUrl from '../../ts/builtins/section-url.ts';
import * as future from '../../ts/builtins/future.ts';
import * as bundleFetch from '../../ts/builtins/bundle-fetch.ts';
import * as diagnostics from '../../ts/builtins/diagnostics.ts';
rstest.mockRequire(
  'web-core-wasm:global-event-emitter',
  () => globalEventEmitter,
);
rstest.mockRequire('web-core-wasm:selector-query', () => selectorQuery);
import * as intersectionObserverModule from '../../ts/builtins/intersection-observer-module.ts';
rstest.mockRequire(
  'web-core-wasm:intersection-observer-module',
  () => intersectionObserverModule,
);
rstest.mockRequire('web-core-wasm:event-target', () => eventTarget);
rstest.mockRequire(
  'web-core-wasm:cross-thread-context',
  () => crossThreadContext,
);
rstest.mockRequire('web-core-wasm:timers', () => ({}));
rstest.mockRequire(
  'web-core-wasm:element',
  () => ({ __WebCoreWasmQueryNodes: rstest.fn() }),
);
import * as animationFrame from '../../ts/builtins/animation-frame.ts';
import * as systemInfo from '../../ts/builtins/system-info.ts';
rstest.mockRequire('web-core-wasm:animation-frame', () => animationFrame);
rstest.mockRequire('web-core-wasm:system-info', () => systemInfo);
// The transport and the worker realm's global scope, as the BTS runtime
// imports them — the real modules. Answered lazily: the mock registrations are
// hoisted above this file's own bindings, and the modules are imported from
// `beforeAll` once those exist.
rstest.mockRequire('web-core-wasm:native-modules', () => transport);
rstest.mockRequire('web-core-wasm:worker', () => worker);
rstest.mockRequire('web-core-wasm:section-url', () => sectionUrl);
rstest.mockRequire('web-core-wasm:future', () => future);
rstest.mockRequire('web-core-wasm:bundle-fetch', () => bundleFetch);
rstest.mockRequire('web-core-wasm:diagnostics', () => diagnostics);
rstest.mockRequire('web-core-wasm-internal:host', () => ({
  requestScriptFrame: rstest.fn(),
  reportScriptError: rstest.fn(),
  logScriptMessage: rstest.fn(),
  hasStyleSheet: rstest.fn(() => true),
  preloadStyleSheet: rstest.fn(),
  adoptStyleSheet: rstest.fn(),
  initialProcessor: () => '',
  initData: () => undefined,
  globalProps: () => undefined,
  // The modules table imports all three; every suite below serves registered
  // sources, so nothing here reaches an external load.
  resolveModuleUrl: () => {
    throw new Error('no module resolution in this suite');
  },
  loadModuleSync: () => {
    throw new Error('no module load in this suite');
  },
  requestModule: () => {
    throw new Error('no module load in this suite');
  },
  // No suite here fetches anything, and so registers no future; the runtime
  // only needs these to exist, because `lynx.fetchBundle` and the `Future`
  // class close over them as it evaluates.
  fetchResource: () => {
    throw new Error('no fetch in this suite');
  },
  waitFuture: () => {
    throw new Error('no future in this suite');
  },
  takeFuture: () => {
    throw new Error('no future in this suite');
  },
  settleFuture: () => {
    throw new Error('no future in this suite');
  },
  // `lynx.performance`'s members, which the runtimes close over as each
  // evaluates; no suite here observes a pipeline.
  generatePipelineId: rstest.fn(() => 1),
  onPipelineStart: rstest.fn(),
  markPipelineTiming: rstest.fn(),
  bindPipelineTimingFlag: rstest.fn(),
  markLoadTiming: rstest.fn(() => false),
  openNativePipeline: rstest.fn(),
  connectBackground: rstest.fn(),
  observePerformance: rstest.fn(),
  takePerformanceEntries: rstest.fn(() => ''),
}));
// Pure: it imports nothing, so the real module stands in for itself.
import * as performance from '../../ts/builtins/performance.ts';
rstest.mockRequire('web-core-wasm:performance', () => performance);

/** What the host hands `invokeNativeModule`, in argument order. */
type Invocation = [
  call: number,
  module: string,
  method: string,
  args: string,
  callbacks: string,
];

let transport: typeof nativeModulesRuntime;
let worker: typeof workerRuntime;
let bts: typeof btsRuntime;
// The real worker scope defines the realm's own `console` on the global it
// runs against, which here is Node's: this is Node's, put back afterwards.
const nodeConsole = Object.getOwnPropertyDescriptor(globalThis, 'console')!;

// Nothing stands in for the global's `postMessage` and `addEventListener`: the
// real `web-core-wasm:worker` defines both on Node's global, and the BTS
// runtime hears `initialize` through the second.
beforeAll(async () => {
  transport = await import('../../ts/builtins/native-modules.ts');
  worker = await import('../../ts/builtins/worker-runtime.ts');
  bts = await import('../../ts/builtins/background-thread-runtime.ts');
});

afterAll(() => {
  Object.defineProperty(globalThis, 'console', nodeConsole);
  // The BTS runtime's own global, which it defines on Node's.
  delete (globalThis as { SystemInfo?: unknown }).SystemInfo;
});

/** The most recent call the host was handed. */
function lastInvocation(): Invocation {
  const calls = invokeNativeModule.mock.calls;
  return calls[calls.length - 1] as Invocation;
}

describe('NativeModules transport', () => {
  it('sends the arguments as JSON with each function argument as null', () => {
    const callback = rstest.fn();
    expect(
      transport.callNativeModule('Echo', 'ping', [1, { x: 1 }, callback, 's']),
    )
      .toBeUndefined();
    const [call, module, method, args, callbacks] = lastInvocation();
    expect([module, method]).toEqual(['Echo', 'ping']);
    expect(args).toBe('[1,{"x":1},null,"s"]');
    expect(callbacks).toBe('2');
    expect(typeof call).toBe('number');
  });

  it('names every function argument and nothing else', () => {
    transport.callNativeModule('Echo', 'pair', [
      () => undefined,
      0,
      () => undefined,
    ]);
    expect(lastInvocation()[4]).toBe('0,2');
    transport.callNativeModule('Echo', 'none', ['only text']);
    expect(lastInvocation()[4]).toBe('');
  });

  it('invokes a callback once, with the spread JSON answer', () => {
    const callback = rstest.fn();
    transport.callNativeModule('Echo', 'ping', [callback]);
    const call = lastInvocation()[0];
    transport.__WebCoreWasmNativeModuleCallback(call, 0, '["pong",2]');
    expect(callback.mock.calls).toEqual([['pong', 2]]);
    // Single-shot, as native's CallbackImpl is: the slot was cleared before
    // the function ran, so a second answer finds nothing.
    transport.__WebCoreWasmNativeModuleCallback(call, 0, '["again"]');
    expect(callback.mock.calls).toEqual([['pong', 2]]);
  });

  it('keeps each function argument of one call apart', () => {
    const success = rstest.fn();
    const failure = rstest.fn();
    transport.callNativeModule('Echo', 'pair', [success, failure]);
    const call = lastInvocation()[0];
    transport.__WebCoreWasmNativeModuleCallback(call, 1, '["no"]');
    expect(failure.mock.calls).toEqual([['no']]);
    expect(success).not.toHaveBeenCalled();
    transport.__WebCoreWasmNativeModuleCallback(call, 0, '[]');
    expect(success.mock.calls).toEqual([[]]);
  });

  it('releases a function without calling it when the module answers nothing', () => {
    const callback = rstest.fn();
    transport.callNativeModule('Echo', 'drop', [callback]);
    const call = lastInvocation()[0];
    transport.__WebCoreWasmNativeModuleCallback(call, 0, undefined);
    expect(callback).not.toHaveBeenCalled();
    transport.__WebCoreWasmNativeModuleCallback(call, 0, '["late"]');
    expect(callback).not.toHaveBeenCalled();
  });

  it('registers nothing for a call whose arguments will not serialize', () => {
    invokeNativeModule.mockClear();
    const stranded = rstest.fn();
    expect(() => transport.callNativeModule('Echo', 'ping', [1n, stranded]))
      .toThrow(TypeError);
    expect(invokeNativeModule).not.toHaveBeenCalled();
    // The next call gets the id the failed one never took, and answering it
    // reaches its own function rather than the stranded one.
    const callback = rstest.fn();
    transport.callNativeModule('Echo', 'ping', [callback]);
    expect(invokeNativeModule).toHaveBeenCalledTimes(1);
    const call = lastInvocation()[0];
    expect(typeof call).toBe('number');
    transport.__WebCoreWasmNativeModuleCallback(call, 0, '[]');
    expect(callback).toHaveBeenCalledTimes(1);
    expect(stranded).not.toHaveBeenCalled();
  });

  it('reports a throwing callback the way an uncaught exception is reported', () => {
    // Through the reporter the realm's runtime installed, which the transport
    // reads at the call: `web-core-wasm:worker` installed the value its global's
    // `reportError` had as it was evaluated, so replacing that property now
    // would not reach it.
    const reportError = rstest.fn();
    eventTarget.installExceptionReporter(reportError);
    const failure = Error('module callback failed');
    transport.callNativeModule('Echo', 'ping', [() => {
      throw failure;
    }]);
    transport.__WebCoreWasmNativeModuleCallback(lastInvocation()[0], 0, '[]');
    expect(reportError).toHaveBeenCalledWith(failure);
  });
});

describe('the BTS NativeModules object', () => {
  // The object `app.NativeModules` named as the runtime evaluated, its keys
  // then, and what the entry saw as it ran.
  let evaluated: object;
  let keysBeforeInitialize: string[];
  const seen: unknown[] = [];

  // The one `initialize` a BTS is posted, delivered once for every test
  // below: the table the MTS realm posts for a view built with one module,
  // `Foo`, declaring one method, `bar`, beside that realm's own `SystemInfo`.
  // Then the `start` the MTS realm posts after its render, which loads the
  // entry.
  beforeAll(() => {
    evaluated = bts.lynx.getApp().NativeModules;
    keysBeforeInitialize = Object.keys(evaluated);
    bts.__WebCoreWasmStartBTS(async (_options, importBeforeEntry) => {
      seen.push(
        Object.keys(bts.NativeModules),
        bts.SystemInfo['pixelRatio'],
        importBeforeEntry,
      );
    });
    worker.__WebCoreWasmDeliverWorkerMessage({
      webCoreWasm: 'runtime',
      method: 'initialize',
      updateData: {},
      systemInfo: systemInfo.createSystemInfo({
        pixelRatio: 1.1,
        pixelWidth: 1287,
        pixelHeight: 2785,
      }),
      nativeModuleTable: '3:Foo3:bar0:',
    });
    worker.__WebCoreWasmDeliverWorkerMessage({
      webCoreWasm: 'runtime',
      method: 'start',
    });
  });

  it('holds the built-in module alone until `initialize` arrives', () => {
    // Which is all a plain `Worker` that imports the runtime ever sees:
    // nothing posts one an `initialize`.
    expect(keysBeforeInitialize).toEqual(['IntersectionObserverModule']);
  });

  it('is built out of the table `initialize` carries, before the entry runs', () => {
    // The entry ran with both in place, and the object it saw is the one
    // every name for `NativeModules` already held.
    expect(seen).toEqual([['IntersectionObserverModule', 'Foo'], 1.1, []]);
    expect(bts.NativeModules).toBe(evaluated);
    expect(bts.lynx.SystemInfo).toBe(bts.SystemInfo);
    expect((globalThis as { SystemInfo?: unknown }).SystemInfo).toBe(
      bts.SystemInfo,
    );
  });

  it('carries exactly the methods the page declared', () => {
    const modules = bts.lynx.getApp().NativeModules as Record<
      string,
      Record<string, Function>
    >;
    expect(Object.keys(modules)).toEqual(['IntersectionObserverModule', 'Foo']);
    invokeNativeModule.mockClear();
    expect(modules['Foo']!['bar']!('x')).toBeUndefined();
    expect(lastInvocation().slice(1)).toEqual(['Foo', 'bar', '["x"]', '']);
    // A method the module did not declare is `undefined`, as native answers.
    expect(modules['Foo']!['nope']).toBeUndefined();
  });

  it('answers `undefined` for a module the host does not have', () => {
    const modules = bts.lynx.getApp().NativeModules as Record<string, unknown>;
    // web-core's answer — a missing key on a plain object — where native
    // answers `null` from its binding proxy.
    expect(modules['Missing']).toBeUndefined();
  });

  it('is the same object the native app exposes as `nativeModuleProxy`', () => {
    // The name ReactLynx reads, kept although nothing is a Proxy any more.
    expect(bts.lynx.getNativeApp().nativeModuleProxy)
      .toBe(bts.lynx.getApp().NativeModules);
  });
});

describe('the module table `initialize` carries', () => {
  it('reads three fields per module and lists the ES modules imported before the entry', () => {
    // `First` and `Second` flagged, `Lazy` with an ES module that loads when
    // imported, `Plain` with none: the flagged ones, in table order.
    const table = bts.readNativeModuleTable(
      '5:First1:a16:esm-before-entry4:Lazy0:3:esm5:Plain0:0:6:Second3:b,c16:esm-before-entry',
    );
    expect(Object.keys(table.modules)).toEqual([
      'First',
      'Lazy',
      'Plain',
      'Second',
    ]);
    expect(Object.keys(table.modules['Second']!)).toEqual(['b', 'c']);
    expect(Object.keys(table.modules['Lazy']!)).toEqual([]);
    expect(table.importBeforeEntry).toEqual(['lynx:First', 'lynx:Second']);
  });

  it('is empty for an empty table', () => {
    expect(bts.readNativeModuleTable('')).toEqual({
      modules: {},
      importBeforeEntry: [],
    });
  });
});
