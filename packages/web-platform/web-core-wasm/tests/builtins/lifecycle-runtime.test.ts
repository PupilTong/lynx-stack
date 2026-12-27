// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  rstest,
} from '@rstest/core';
import * as eventTarget from '../../ts/builtins/event-target.ts';
import * as crossThreadContext from '../../ts/builtins/cross-thread-context.ts';
import type * as mtsRuntime from '../../ts/builtins/main-thread-runtime.ts';
import type * as animationFrame from '../../ts/builtins/animation-frame.ts';
import * as systemInfo from '../../ts/builtins/system-info.ts';
import type { BackgroundCalls } from '../../ts/shared/background-calls.ts';
// Answered lazily: the animation-frame module imports
// `web-core-wasm-internal:host`, whose replacement below is built out of this
// file's own bindings, so it may not be required above them.
let animationFrames: typeof animationFrame;
rstest.mockRequire('web-core-wasm:animation-frame', () => animationFrames);
rstest.mockRequire('web-core-wasm:system-info', () => systemInfo);
const queryNodes = rstest.fn();
// The realm's exposure switch, which lists the elements `web-core-wasm:element`
// registered to the host; this suite pins what each thread's `lynx` hands it.
const switchExposure = rstest.fn();
// One PAPI member, which the main-thread runtime puts on the realm's global.
const flushElementTree = rstest.fn();
rstest.mockRequire('web-core-wasm:element', () => ({
  __WebCoreWasmQueryNodes: queryNodes,
  __WebCoreWasmSwitchExposure: switchExposure,
  __FlushElementTree: flushElementTree,
}));

rstest.mockRequire('web-core-wasm:event-target', () => eventTarget);
rstest.mockRequire(
  'web-core-wasm:cross-thread-context',
  () => crossThreadContext,
);
// The realm's intersection service is stood in for: this suite pins the
// commands it is handed, and where the entries its sink sends go.
import type { IntersectionSink } from '../../ts/builtins/intersection-observer.ts';
const handleIntersectionCommand = rstest.fn();
const disposeIntersectionObservers = rstest.fn();
let intersectionSink: IntersectionSink | undefined;
rstest.mockRequire('web-core-wasm:intersection-observer', () => ({
  handleIntersectionCommand,
  disposeIntersectionObservers,
  installIntersectionSink: (send: IntersectionSink) => {
    intersectionSink = send;
  },
}));
import * as record from '../../ts/builtins/record.ts';
rstest.mockRequire('web-core-wasm:record', () => record);
rstest.mockRequire('web-core-wasm:timers', () => ({}));
rstest.mockRequire('web-core-wasm:abort', () => ({}));
import type * as sectionUrl from '../../ts/builtins/section-url.ts';
import type * as bundleFetch from '../../ts/builtins/bundle-fetch.ts';
import type * as future from '../../ts/builtins/future.ts';
import type * as diagnosticsModule from '../../ts/builtins/diagnostics.ts';
// Answered lazily for the reason `web-core-wasm:animation-frame` is.
let sectionUrls: typeof sectionUrl;
let bundleFetches: typeof bundleFetch;
let futures: typeof future;
let diagnostics: typeof diagnosticsModule;
rstest.mockRequire('web-core-wasm:section-url', () => sectionUrls);
rstest.mockRequire('web-core-wasm:bundle-fetch', () => bundleFetches);
rstest.mockRequire('web-core-wasm:future', () => futures);
rstest.mockRequire('web-core-wasm:diagnostics', () => diagnostics);
const requestScriptFrame = rstest.fn();
// Every stylesheet is held unless a test says otherwise.
const hasStyleSheet = rstest.fn((_url: string) => true);
const preloadStyleSheet = rstest.fn();
const adoptStyleSheet = rstest.fn();
const reportedErrors = rstest.fn();
const consoleMessages = rstest.fn();
/** What the realm told its background thread, in order: the function's name and its arguments, as a Worker would get them. */
const sent: [name: keyof BackgroundCalls, ...values: unknown[]][] = [];
const recorded = (name: keyof BackgroundCalls) => (...values: unknown[]) => {
  sent.push([name, ...values.map((value) => structuredClone(value))]);
};
const taken = Promise.resolve();
const backgroundCalls: BackgroundCalls = {
  start: recorded('start'),
  publishEvent: recorded('publishEvent'),
  publicComponentEvent: recorded('publicComponentEvent'),
  dispatchContextEvent: recorded('dispatchContextEvent'),
  sendGlobalEvent: recorded('sendGlobalEvent'),
  updateData(...values) {
    recorded('updateData')(...values);
    return taken;
  },
  updateGlobalProps: recorded('updateGlobalProps'),
  dispatchIntersectionObserverEvent: recorded(
    'dispatchIntersectionObserverEvent',
  ),
  dispatchI18nResource: recorded('dispatchI18nResource'),
};
// The runtime reads the view's page data as it evaluates; this view has none.
rstest.mockRequire('web-core-wasm-internal:host', () => ({
  requestScriptFrame,
  reportScriptError: reportedErrors,
  logScriptMessage: consoleMessages,
  hasStyleSheet,
  preloadStyleSheet,
  adoptStyleSheet,
  initialProcessor: () => '',
  initData: () => undefined,
  globalProps: () => undefined,
  background: () => backgroundCalls,
  nativeModuleEsmsBeforeEntry: () => '9:lynx:Echo',
  // The two members every synchronous load is written over, stood in for:
  // Node's own `URL`, and `new Function` for the wrapper the engine compiles a
  // body in.
  resolveModuleUrl: (base: string, specifier: string): string =>
    new URL(specifier, base).href,
  loadModuleSync: (url: string, parameters: string) =>
    loadModuleSync(url, parameters),
  settleFuture: () => undefined,
  // No suite here fetches anything or waits; the runtime only needs these to
  // exist, because `lynx.fetchBundle` and the `Future` class close over them
  // as each evaluates.
  fetchResource: () => {
    throw new Error('no fetch in this suite');
  },
  waitFuture: () => {
    throw new Error('no wait in this suite');
  },
  takeFuture: () => {
    throw new Error('no wait in this suite');
  },
  // `lynx.performance`'s members, which the runtime closes over as it
  // evaluates; no suite here observes a pipeline.
  generatePipelineId: rstest.fn(() => 1),
  onPipelineStart: rstest.fn(),
  markPipelineTiming: rstest.fn(),
  bindPipelineTimingFlag: rstest.fn(),
  markLoadTiming: rstest.fn(() => false),
  openNativePipeline: rstest.fn(),
}));
// Pure: it imports nothing, so the real module stands in for itself.
import * as performance from '../../ts/builtins/performance.ts';
rstest.mockRequire('web-core-wasm:performance', () => performance);

/** What the mock host serves a load from, by the URL it is asked for. */
const hostFiles = new Map<string, string>();
/** The bodies among them, as the namespace of the module each one is. */
const hostModules = new Map<string, object>();
/** Every load, as the URL and the parameter list it was asked for. */
const moduleLoads: [string, string][] = [];

function loadModuleSync(url: string, parameters: string) {
  moduleLoads.push([url, parameters]);
  // An ES module the engine compiled, linked
  // and evaluated, answered as its namespace object.
  const namespace = hostModules.get(url);
  if (namespace !== undefined) {
    return { url, kind: 'module' as const, value: namespace };
  }
  const text = hostFiles.get(url);
  if (text === undefined) throw new Error(`cannot load '${url}'`);
  if (url.split(/[?#]/)[0]!.endsWith('.json')) {
    return { url, kind: 'json' as const, value: JSON.parse(text) };
  }
  return {
    url,
    kind: 'commonjs' as const,
    value: new Function(...parameters.split(', '), text),
  };
}

/** What this suite installs on Node's `globalThis`, the realm's global. */
interface TestScope {
  processData: ((data: unknown, processor: string) => unknown) | undefined;
  processEvalResult: ((result: unknown, name: string) => unknown) | undefined;
  renderPage: ((data: unknown, options: unknown) => unknown) | undefined;
  updatePage: ((data: unknown, options: unknown) => unknown) | undefined;
  updateGlobalProps: unknown;
  /** What a loaded Lepus chunk calls with the bindings it was given. */
  __webCoreWasmChunkRan?: (...bindings: unknown[]) => void;
  lepusMethod?: ((data: unknown) => unknown) | undefined;
}

const scope = globalThis as unknown as TestScope;
let mts: typeof mtsRuntime;

beforeAll(async () => {
  diagnostics = await import('../../ts/builtins/diagnostics.ts');
  sectionUrls = await import('../../ts/builtins/section-url.ts');
  futures = await import('../../ts/builtins/future.ts');
  bundleFetches = await import('../../ts/builtins/bundle-fetch.ts');
  animationFrames = await import('../../ts/builtins/animation-frame.ts');
  mts = await import('../../ts/builtins/main-thread-runtime.ts');
  mts.__WebCoreWasmInitEntry(
    'https://example.test/page/main.js?version=2#entry',
  );
});

beforeEach(() => {
  sent.length = 0;
});

describe('main-thread lifecycle runtime', () => {
  it('puts the Element PAPI and lynx on the main-thread realm\'s global', () => {
    const global = globalThis as unknown as Record<string, unknown>;
    expect(global['__FlushElementTree']).toBe(flushElementTree);
    expect(global['lynx']).toBe(mts.lynx);
    expect(mts.mainThreadGlobals()).toEqual({
      __FlushElementTree: flushElementTree,
      lynx: mts.lynx,
    });
    for (const name of ['__FlushElementTree', 'lynx']) {
      expect(Object.getOwnPropertyDescriptor(globalThis, name)).toMatchObject({
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    // The runtime's own entry points stay bindings.
    expect('__WebCoreWasmQueryNodes' in globalThis).toBe(false);
    expect('__WebCoreWasmSwitchExposure' in globalThis).toBe(false);
  });

  it('resolves the card alias to stylesheet URLs and keeps opaque handles', () => {
    expect(mts.__Card__).toBe(
      'https://example.test/page/main.js?version=2#entry',
    );
    // Held, so each is a handle rather than `null`.
    const first = mts.__LoadStyleSheet('CSS', '__Card__')!;
    const second = mts.__LoadStyleSheet('CSS', mts.__Card__)!;
    expect(preloadStyleSheet.mock.calls).toEqual([
      ['https://example.test/page/main.js/custom_section/CSS.css?version=2#entry'],
      ['https://example.test/page/main.js/custom_section/CSS.css?version=2#entry'],
    ]);
    expect(first).not.toBe(second);
    expect(mts.__AdoptStyleSheet(first)).toBeNull();
    expect(mts.__AdoptStyleSheet(first)).toBeNull();
    expect(adoptStyleSheet.mock.calls).toEqual([
      ['https://example.test/page/main.js/custom_section/CSS.css?version=2#entry'],
      ['https://example.test/page/main.js/custom_section/CSS.css?version=2#entry'],
    ]);
    // The handle is only as good as the URL it names: no realm state stands
    // behind it any more.
    expect(first).toEqual({
      url:
        'https://example.test/page/main.js/custom_section/CSS.css?version=2#entry',
    });
    expect(() => mts.__AdoptStyleSheet({} as { url: string })).toThrow();
    expect(() => Reflect.apply(mts.__AdoptStyleSheet, undefined, [null]))
      .toThrow();
    expect(() => Reflect.apply(mts.__LoadStyleSheet, undefined, ['CSS']))
      .toThrow();
  });

  it('passes external and escaped stylesheet URLs to the same loader', () => {
    preloadStyleSheet.mockClear();
    mts.__LoadStyleSheet('CSS', 'https://cdn.test/component.bundle?rev=3');
    mts.__LoadStyleSheet('A &/中', './component.bundle#entry');
    expect(preloadStyleSheet.mock.calls).toEqual([
      ['https://cdn.test/component.bundle/custom_section/CSS.css?rev=3'],
      ['./component.bundle/custom_section/A%20%26%2F%E4%B8%AD.css#entry'],
    ]);
  });

  it('answers null for a section the fetcher does not hold, and preloads nothing', () => {
    preloadStyleSheet.mockClear();
    adoptStyleSheet.mockClear();
    hasStyleSheet.mockClear();
    hasStyleSheet.mockImplementationOnce(() => false);
    expect(mts.__LoadStyleSheet('CSS', 'https://cdn.test/no-css.bundle'))
      .toBeNull();
    // The probe is asked about the composed URL, and nothing is requested.
    expect(hasStyleSheet.mock.calls).toEqual([
      ['https://cdn.test/no-css.bundle/custom_section/CSS.css'],
    ]);
    expect(preloadStyleSheet).not.toHaveBeenCalled();
    expect(adoptStyleSheet).not.toHaveBeenCalled();
    // A held one is still the handle naming its URL, and preloaded.
    expect(mts.__LoadStyleSheet('CSS', 'https://cdn.test/css.bundle'))
      .toEqual({ url: 'https://cdn.test/css.bundle/custom_section/CSS.css' });
    expect(preloadStyleSheet.mock.calls).toEqual([
      ['https://cdn.test/css.bundle/custom_section/CSS.css'],
    ]);
  });

  it('throws a load failure from adopt in the same call', () => {
    const handle = mts.__LoadStyleSheet('CSS', '__Card__')!;
    adoptStyleSheet.mockImplementationOnce(() => {
      throw Error('CSS unavailable');
    });
    expect(() => mts.__AdoptStyleSheet(handle)).toThrow('CSS unavailable');
  });

  it('loads a named Lepus chunk through the host and runs it on every call', () => {
    moduleLoads.length = 0;
    reportedErrors.mockClear();
    // The chunk URL is `PageSource`'s own `named_chunk_url`: the entry path,
    // the percent-encoded name as a `.js` file, the `?#` suffix kept.
    const worklet =
      'https://example.test/page/main.js/worklet.js?version=2#entry';
    const escaped =
      'https://example.test/page/main.js/A%20%26%2F%E4%B8%AD.js?version=2#entry';
    const ran: unknown[][] = [];
    scope.__webCoreWasmChunkRan = (...bindings: unknown[]) => {
      ran.push(bindings);
    };
    // A chunk the host answers as a script, which no container's writer
    // wrote: its bindings are the parameters of the body the host compiled,
    // and its `var` is local to the call.
    hostFiles.set(
      worklet,
      '__webCoreWasmChunkRan(__Card__, lynx, __LoadStyleSheet, __WebCoreWasmQueryNodes);'
        + ' var chunkLocal = 1;',
    );
    hostFiles.set(escaped, '__webCoreWasmChunkRan();');

    expect(mts.__LoadLepusChunk('worklet', {})).toBe(true);
    expect(
      mts.__LoadLepusChunk('worklet', { dynamicComponentEntry: '__Card__' }),
    ).toBe(true);
    expect(
      mts.__LoadLepusChunk('A &/中', { dynamicComponentEntry: mts.__Card__ }),
    ).toBe(true);
    // One load and one run per call: nothing caches a chunk.
    expect(moduleLoads.map(([url]) => url)).toEqual([
      worklet,
      worklet,
      escaped,
    ]);
    expect(ran).toHaveLength(3);
    expect(ran[0]).toEqual([
      mts.__Card__,
      mts.lynx,
      mts.__LoadStyleSheet,
      queryNodes,
    ]);
    expect('chunkLocal' in scope).toBe(false);
    // Every binding `MTS_CHUNK_PREAMBLE` imports is a parameter, PAPI included.
    const parameters = moduleLoads[0]![1].split(', ');
    expect(parameters).toEqual(expect.arrayContaining([
      '__WebCoreWasmQueryNodes',
      '__Card__',
      'lynx',
      'console',
      'SystemInfo',
      '__globalProps',
      'NativeModules',
      '_AddEventListener',
      '_ReportError',
      '_SetSourceMapRelease',
      '__OnLifecycleEvent',
      '__LoadLepusChunk',
      '__LoadStyleSheet',
      '__AdoptStyleSheet',
    ]));
    expect(new Set(parameters).size).toBe(parameters.length);
    expect(reportedErrors).not.toHaveBeenCalled();

    // A chunk of another component is neither loaded nor run.
    moduleLoads.length = 0;
    expect(mts.__LoadLepusChunk('worklet', { dynamicComponentEntry: 'absent' }))
      .toBe(false);
    expect(moduleLoads).toEqual([]);
  });

  it('calls a chunk answered as a module through its default export on every call', () => {
    moduleLoads.length = 0;
    reportedErrors.mockClear();
    const url = 'https://example.test/page/main.js/compiled.js?version=2#entry';
    const receivers: unknown[] = [];
    // The engine's answer for a module: its namespace, evaluated once, whose
    // default export is the chunk's script, called with no receiver.
    hostModules.set(url, {
      default: function(this: unknown, ...rest: unknown[]) {
        receivers.push(this);
        expect(rest).toEqual([]);
      },
    });
    expect(mts.__LoadLepusChunk('compiled', {})).toBe(true);
    expect(mts.__LoadLepusChunk('compiled', {})).toBe(true);
    expect(receivers).toEqual([undefined, undefined]);
    expect(moduleLoads.map(([loaded]) => loaded)).toEqual([url, url]);
    expect(reportedErrors).not.toHaveBeenCalled();

    // A default export that throws, or one that is not callable, is
    // reported, and the chunk was found.
    hostModules.set(url, {
      default() {
        throw Error('module chunk failed');
      },
    });
    expect(mts.__LoadLepusChunk('compiled', {})).toBe(true);
    expect(reportedErrors).toHaveBeenCalledTimes(1);
    expect(reportedErrors.mock.calls[0]![1]).toContain('module chunk failed');
    hostModules.set(url, { default: 1 });
    expect(mts.__LoadLepusChunk('compiled', {})).toBe(true);
    expect(reportedErrors).toHaveBeenCalledTimes(2);
    hostModules.delete(url);
  });

  it('answers a chunk the host cannot load with false, and a chunk that fails with true', () => {
    moduleLoads.length = 0;
    reportedErrors.mockClear();
    // No such chunk: the load throws an ordinary Error, and nothing is
    // reported — this page simply does not carry that name.
    expect(mts.__LoadLepusChunk('missing', {})).toBe(false);
    expect(moduleLoads.map(([url]) => url))
      .toEqual([
        'https://example.test/page/main.js/missing.js?version=2#entry',
      ]);
    expect(reportedErrors).not.toHaveBeenCalled();

    // Found, and its body threw: native answers true for a chunk it found,
    // and the exception is reported.
    hostFiles.set(
      'https://example.test/page/main.js/throws.js?version=2#entry',
      'throw Error(\'chunk failed\');',
    );
    expect(mts.__LoadLepusChunk('throws', {})).toBe(true);
    expect(reportedErrors).toHaveBeenCalledTimes(1);
    expect(reportedErrors.mock.calls[0]![1]).toContain('chunk failed');

    // Found, and it does not compile: the host answers a SyntaxError, which
    // is a chunk that exists too.
    reportedErrors.mockClear();
    hostFiles.set(
      'https://example.test/page/main.js/broken.js?version=2#entry',
      '(',
    );
    expect(mts.__LoadLepusChunk('broken', {})).toBe(true);
    expect(reportedErrors).toHaveBeenCalledTimes(1);
    expect(reportedErrors.mock.calls[0]![0]).toBe('error');

    expect(() => Reflect.apply(mts.__LoadLepusChunk, undefined, ['worklet']))
      .toThrow(TypeError);
    expect(() =>
      Reflect.apply(mts.__LoadLepusChunk, undefined, ['worklet', null])
    )
      .toThrow(TypeError);
    expect(() => Reflect.apply(mts.__LoadLepusChunk, undefined, [1, {}]))
      .toThrow(TypeError);
  });

  it('asks the host for a frame through requestScriptFrame', () => {
    // What each frame does is `web-core-wasm:animation-frame`'s, and
    // animation-frame.test.ts pins it.
    requestScriptFrame.mockClear();
    const id = mts.lynx.requestAnimationFrame(() => undefined);
    mts.lynx.cancelAnimationFrame(id);
    expect(requestScriptFrame.mock.calls).toEqual([[true], [false]]);
  });

  it('starts the background thread with the processed data and this realm\'s SystemInfo', () => {
    const background = mts.__WebCoreWasmBackgroundWorker();
    const key = mts.__WebCoreWasmWorkerKey(background);
    expect([background, key]).toEqual([undefined, undefined]);
    mts.__WebCoreWasmConnectBackground(background, { seed: 1 });
    expect(sent).toEqual([['start', { seed: 1 }, mts.SystemInfo]]);
  });

  it('tells the background thread each handler and Context event at the call, in order', () => {
    const contextEvent = { type: 'custom', data: 0, extra: true };
    mts.__WebCoreWasmPublishEvent(undefined, 'first', { value: 1 });
    mts.lynx.getJSContext().dispatchEvent(contextEvent);
    mts.__WebCoreWasmPublishEvent('component', 'second', { value: 3 });
    contextEvent.data = 2;
    mts.__OnLifecycleEvent(['first-screen']);
    expect(sent).toEqual([
      ['publishEvent', 'first', { value: 1 }],
      ['dispatchContextEvent', { type: 'custom', data: 0 }],
      ['publicComponentEvent', 'component', 'second', { value: 3 }],
      ['dispatchContextEvent', {
        type: '__OnLifecycleEvent',
        data: ['first-screen'],
      }],
    ]);
  });

  it('answers callLepusMethod with the global function\'s result, as it is', async () => {
    const promise = Promise.resolve(7);
    scope.lepusMethod = rstest.fn(function(this: unknown, data) {
      expect(this).toBe(scope);
      return data;
    });
    try {
      for (const data of [undefined, null, 42, promise]) {
        expect(mts.__WebCoreWasmCallLepusMethod('lepusMethod', data)).toBe(
          data,
        );
      }
      scope.lepusMethod = () => {
        throw new TypeError('method failed');
      };
      expect(() => mts.__WebCoreWasmCallLepusMethod('lepusMethod', {}))
        .toThrow('method failed');
    } finally {
      delete scope.lepusMethod;
    }
    consoleMessages.mockClear();
    expect(mts.__WebCoreWasmCallLepusMethod('absent', {})).toBeUndefined();
    expect(consoleMessages).toHaveBeenCalledExactlyOnceWith(
      'error',
      'Method absent not found on mainThreadGlobalThis',
    );
  });

  it('answers a node query with its result, and one that fails with status 1', async () => {
    const token = {
      type: 0,
      identifier: '#target',
      component_id: '',
      first_only: true,
      root_unique_id: undefined,
    };
    const fields = { operation: 'fields', token, params: ['id'] } as const;
    const invoke = {
      operation: 'invoke',
      token,
      params: { method: 'getValue', params: {} },
    } as const;
    const result = { data: { id: 'target' }, status: { code: 0 } };
    queryNodes.mockImplementationOnce(() => result);
    expect(mts.__WebCoreWasmAnswerQuery(fields)).toBe(result);
    expect(queryNodes).toHaveBeenLastCalledWith(fields);

    reportedErrors.mockClear();
    const failed = { code: 1, data: 'Error: query failed' };
    const throws = () => {
      throw Error('query failed');
    };
    queryNodes.mockImplementationOnce(throws);
    expect(mts.__WebCoreWasmAnswerQuery(fields)).toEqual({
      status: failed,
      data: null,
    });
    queryNodes.mockImplementationOnce(throws);
    expect(
      mts.__WebCoreWasmAnswerQuery({
        ...fields,
        token: { ...token, first_only: false },
      }),
    ).toEqual({ status: failed, data: [] });
    queryNodes.mockImplementationOnce(() =>
      Promise.reject(Error('query failed'))
    );
    expect(await mts.__WebCoreWasmAnswerQuery(invoke)).toEqual(failed);
    expect(reportedErrors).toHaveBeenCalledTimes(3);
  });

  it('runs the root of a component once per URL and hands its value to processEvalResult', () => {
    const root = 'https://cdn.test/lazy.bundle/root.js';
    hostFiles.set(root, 'module.exports = { component: true };');
    moduleLoads.length = 0;
    const seen = rstest.fn();
    scope.processEvalResult = seen;
    try {
      mts.__WebCoreWasmEvaluateComponent(
        'https://cdn.test/lazy.bundle',
        './lazy.bundle',
      );
    } finally {
      scope.processEvalResult = undefined;
    }
    expect(seen.mock.calls).toEqual([[{ component: true }, './lazy.bundle']]);
    expect(moduleLoads.map(([url]) => url)).toEqual([root]);
    expect(() =>
      mts.__WebCoreWasmEvaluateComponent('https://cdn.test/none.bundle', 'x')
    ).toThrow('cannot load');
  });
});

describe('runtime events and diagnostics', () => {
  it('reports engine listener errors through dispatchEvent and preserves the event walk', async () => {
    const engine = mts.lynx.getEngine();
    const event = {
      type: 'engine-error-test',
      data: 1,
      defaultPrevented: true,
    };
    const order: string[] = [];
    const first = rstest.fn(function(this: unknown, received: unknown) {
      expect(this).toBe(engine);
      expect(received).toBe(event);
      order.push('first');
      Promise.resolve().then(() => {
        order.push('job');
      });
      throw Error('engine listener failed');
    });
    const second = rstest.fn((received: unknown) => {
      expect(received).toBe(event);
      order.push('second');
    });
    reportedErrors.mockClear();
    engine.addEventListener(event.type, first, { once: true });
    engine.addEventListener(event.type, second);
    try {
      expect(engine.dispatchEvent(event)).toBe(false);
      expect(order).toEqual(['first', 'second']);
      expect(reportedErrors).toHaveBeenCalledExactlyOnceWith(
        'error',
        expect.stringContaining('engine listener failed'),
      );
      engine.removeEventListener(event.type, second);
      expect(engine.dispatchEvent({ ...event, defaultPrevented: false })).toBe(
        true,
      );
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      expect(order).toEqual(['first', 'second', 'job']);
    } finally {
      engine.removeEventListener(event.type, first);
      engine.removeEventListener(event.type, second);
      reportedErrors.mockClear();
    }
  });

  it('isolates the listeners of a Context event arriving from the background thread', () => {
    const jsContext = mts.lynx.getJSContext();
    const order: unknown[] = [];
    const first = (event: unknown) => {
      order.push(event);
      throw Error('context listener failed');
    };
    const second = () => {
      order.push('second');
    };
    reportedErrors.mockClear();
    jsContext.addEventListener('isolated', first);
    jsContext.addEventListener('isolated', second);
    try {
      expect(() =>
        mts.__WebCoreWasmReceiveContextEvent({ type: 'isolated', data: 1 })
      ).not.toThrow();
      expect(order).toEqual([
        { type: 'isolated', data: 1, origin: 'JSContext' },
        'second',
      ]);
      expect(reportedErrors).toHaveBeenCalledExactlyOnceWith(
        'error',
        expect.stringContaining('context listener failed'),
      );
    } finally {
      jsContext.removeEventListener('isolated', first);
      jsContext.removeEventListener('isolated', second);
      reportedErrors.mockClear();
    }
  });

  it('uses merged host props, current MTS hooks and native engine-event precedence', () => {
    const old = scope.updateGlobalProps;
    const initial = {
      initData: mts.lynx.__initData,
      globalProps: mts.lynx.__globalProps,
      systemInfo: mts.SystemInfo,
    };
    mts.__WebCoreWasmInitializeMTS({
      ...initial,
      globalProps: { keep: 1, nested: { value: 2 } },
    });
    const before = mts.lynx.__globalProps;
    (before['nested'] as { value: number }).value = 99;
    const apply = (data: Record<string, unknown>) =>
      mts.__WebCoreWasmUpdateGlobalProps(data);
    const listener = rstest.fn(event => {
      expect(event).toEqual({
        type: '__UpdateGlobalProps',
        data: [mts.lynx.__globalProps],
      });
      expect(sent).toEqual([]);
      throw Error('global props hook failed');
    });
    const hook = rstest.fn();
    try {
      scope.updateGlobalProps = hook;
      mts.lynx.getEngine().addEventListener('__UpdateGlobalProps', listener);
      apply(JSON.parse('{"seed":3,"__proto__":{"own":true},"a.b":4}'));
      expect(hook).not.toHaveBeenCalled();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(reportedErrors).toHaveBeenLastCalledWith(
        'error',
        expect.stringContaining('global props hook failed'),
      );
      expect((mts.lynx.__globalProps['nested'] as { value: number }).value)
        .toBe(2);
      expect(before).toEqual({ keep: 1, nested: { value: 99 } });
      expect(Object.hasOwn(mts.lynx.__globalProps, '__proto__')).toBe(true);
      expect(Object.getPrototypeOf(mts.lynx.__globalProps)).toBe(
        Object.prototype,
      );
      expect(mts.lynx.__globalProps['a.b']).toBe(4);
      // The background thread is given what the page gave, after this realm's hook.
      expect(sent.splice(0)).toEqual([
        [
          'updateGlobalProps',
          JSON.parse('{"seed":3,"__proto__":{"own":true},"a.b":4}'),
        ],
      ]);
      mts.lynx.getEngine().removeEventListener('__UpdateGlobalProps', listener);
      apply({ keep: null });
      expect(hook).toHaveBeenCalledWith(mts.lynx.__globalProps);
      expect(mts.lynx.__globalProps).toMatchObject({ seed: 3, keep: null });
      scope.updateGlobalProps = 3;
      expect(() => apply({ seed: 4 })).not.toThrow();
    } finally {
      mts.lynx.getEngine().removeEventListener('__UpdateGlobalProps', listener);
      scope.updateGlobalProps = old;
      mts.__WebCoreWasmInitializeMTS(initial);
    }
  });

  it('gives the background thread the processed data after updatePage, whatever either hook does', async () => {
    const oldProcess = scope.processData, oldUpdate = scope.updatePage;
    const update = rstest.fn(() => {
      expect(sent).toEqual([]);
    });
    const engine = mts.lynx.getEngine();
    engine.addEventListener('__UpdatePage', update);
    try {
      scope.updatePage = () => {
        throw Error('engine listener must take precedence');
      };
      const processed = { count: 42, missing: undefined, nan: NaN };
      const process = rstest.fn(() => processed);
      scope.processData = process;
      for (const reset of [false, true]) {
        const answer = mts.__WebCoreWasmUpdateData({ raw: 7 }, '', reset);
        expect(answer).toBe(taken);
        expect(process).toHaveBeenLastCalledWith({ raw: 7 }, '');
        expect(update).toHaveBeenLastCalledWith({
          type: '__UpdatePage',
          data: [processed, {
            resetPageData: reset,
            reloadFromJS: false,
            reloadTemplate: false,
            nativeUpdateDataOrder: 0,
          }],
        });
        expect(sent.splice(0)).toEqual([['updateData', processed, '']]);
      }
      engine.removeEventListener('__UpdatePage', update);
      scope.updatePage = rstest.fn();
      for (
        const value of [undefined, null, [], false, 7, 'wrong', () => ({})]
      ) {
        scope.processData = () => value;
        void mts.__WebCoreWasmUpdateData({ raw: 8 }, '', false);
        expect(scope.updatePage).toHaveBeenLastCalledWith(
          { raw: 8 },
          expect.objectContaining({ resetPageData: false }),
        );
        expect(sent.splice(0)).toEqual([['updateData', { raw: 8 }, '']]);
      }
      scope.processData = () => {
        throw Error('update processor failed');
      };
      scope.updatePage = () => {
        throw Error('update renderer failed');
      };
      const errors = reportedErrors.mock.calls.length;
      void mts.__WebCoreWasmUpdateData({ raw: 9 }, '', true);
      expect(sent).toEqual([['updateData', { raw: 9 }, '']]);
      expect(reportedErrors.mock.calls.slice(errors).map(call => call[1]))
        .toEqual([
          expect.stringContaining('update processor failed'),
          expect.stringContaining('update renderer failed'),
        ]);
    } finally {
      engine.removeEventListener('__UpdatePage', update);
      scope.processData = oldProcess;
      scope.updatePage = oldUpdate;
    }
  });

  it('selects named MTS processors and preserves raw data/name only in JS processor mode', () => {
    const oldProcess = scope.processData,
      oldRender = scope.renderPage,
      oldUpdate = scope.updatePage;
    const initial = {
      initData: mts.lynx.__initData,
      globalProps: mts.lynx.__globalProps,
      systemInfo: mts.SystemInfo,
    };
    const engine = mts.lynx.getEngine(), render = rstest.fn();
    engine.addEventListener('__RenderPage', render);
    try {
      for (const onJS of [false, true]) {
        mts.__WebCoreWasmInitializeMTS({
          ...initial,
          processorName: 'initial',
          enableJSDataProcessor: onJS,
        });
        const process = rstest.fn((data, name) => ({
          value: data.raw + 1,
          name,
        }));
        scope.processData = process;
        scope.renderPage = () => {
          throw Error('legacy renderer must not run beside engine listener');
        };
        scope.updatePage = rstest.fn();
        const data = mts.__WebCoreWasmProcessInitData({ raw: 3 });
        mts.__WebCoreWasmRenderPage(data);
        expect(data).toEqual(onJS ? { raw: 3 } : { value: 4, name: 'initial' });
        expect(render).toHaveBeenLastCalledWith({
          type: '__RenderPage',
          data: [data, {
            preLoadTemplate: false,
            ...(onJS ? { processorName: 'initial' } : {}),
          }],
        });
        for (const type of [0, 1]) {
          void mts.__WebCoreWasmUpdateData(
            { raw: 5 },
            'next',
            type === 1,
          );
          const data = onJS ? { raw: 5 } : { value: 6, name: 'next' };
          expect(scope.updatePage).toHaveBeenLastCalledWith(data, {
            resetPageData: type === 1,
            reloadFromJS: false,
            reloadTemplate: false,
            nativeUpdateDataOrder: 0,
            ...(onJS ? { processorName: 'next' } : {}),
          });
          expect(sent.splice(0)).toEqual([['updateData', data, 'next']]);
        }
        expect(process.mock.calls.map(call => call[1])).toEqual(
          onJS ? [] : ['initial', 'next', 'next'],
        );
      }
    } finally {
      mts.__WebCoreWasmInitializeMTS(initial);
      scope.processData = oldProcess;
      scope.renderPage = oldRender;
      scope.updatePage = oldUpdate;
      engine.removeEventListener('__RenderPage', render);
    }
  });

  it('sends each exposure record list as the global event\'s one argument, exposure first', () => {
    const before = Date.now();
    // The records themselves are element-papi.test.ts's: here they only have
    // to be sent as built, with one timestamp per flush.
    type Entry = Parameters<
      typeof mts.__WebCoreWasmSendExposureRecords
    >[0][number];
    const entry = (uid: number) => ({ uid } as unknown as Entry);
    mts.__WebCoreWasmSendExposureRecords([entry(42), entry(43)], [entry(72)]);
    // An empty list is not sent.
    mts.__WebCoreWasmSendExposureRecords([], [entry(73)]);
    const events = sent as unknown as [
      string,
      string,
      [{ uid: number; timestamp: number }[]],
    ][];
    expect(
      events.map((
        [call, name, [list]],
      ) => [call, name, list.map(({ uid }) => uid)]),
    ).toEqual([
      ['sendGlobalEvent', 'exposure', [42, 43]],
      ['sendGlobalEvent', 'disexposure', [72]],
      ['sendGlobalEvent', 'disexposure', [73]],
    ]);
    const stamps = events.slice(0, 2).flatMap(([, , [list]]) =>
      list.map(({ timestamp }) => timestamp)
    );
    expect(new Set(stamps).size).toBe(1);
    expect(stamps[0]).toBeGreaterThanOrEqual(before);
    expect(stamps[0]).toBeLessThanOrEqual(Date.now());
  });

  it('switches exposure for either thread, with web-core\'s sendEvent default', () => {
    switchExposure.mockClear();
    mts.lynx.stopExposure();
    mts.lynx.stopExposure({ sendEvent: false });
    mts.lynx.stopExposure({});
    mts.lynx.resumeExposure();
    mts.lynx.setObserverFrameRate({ forPageRect: 10, forExposureCheck: 10 });
    // `on`, then `sendEvent`, which a resume does not read.
    expect(switchExposure.mock.calls).toEqual([
      [false, true],
      [false, false],
      [false, true],
      [true, false],
    ]);
    switchExposure.mockClear();

    mts.__WebCoreWasmBackgroundExposure(false, false);
    mts.__WebCoreWasmBackgroundExposure(true, true);
    expect(switchExposure.mock.calls).toEqual([[false, false], [true, true]]);
  });

  it('hands the background thread\'s observer commands to the service and its entries back', () => {
    const command = { type: 'disconnect', observerId: 0 } as const;
    mts.__WebCoreWasmIntersectionCommand(command);
    expect(handleIntersectionCommand).toHaveBeenCalledExactlyOnceWith(command);
    const payload = {
      relativeRect: { left: 0, right: 400, top: 0, bottom: 300 },
      boundingClientRect: { left: 0, right: 100, top: 0, bottom: 80 },
      intersectionRect: { left: 0, right: 100, top: 0, bottom: 80 },
      intersectionRatio: 1,
      isIntersecting: true,
      time: 0,
      observerId: 't',
    };
    intersectionSink!(3, 4, payload);
    expect(sent).toEqual([
      ['dispatchIntersectionObserverEvent', 3, 4, payload],
    ]);
  });

  it('reports diagnostics to the host, with severity, values and Error stacks', () => {
    reportedErrors.mockClear();
    consoleMessages.mockClear();
    const error = new Error('render failed');
    mts._ReportError(error, { level: 'warning' });
    expect(reportedErrors).toHaveBeenLastCalledWith(
      'warn',
      expect.stringContaining('render failed'),
    );
    mts.lynx.reportError('still running', { level: 'fatal' });
    expect(reportedErrors).toHaveBeenLastCalledWith('fatal', 'still running');
    mts.console['log']?.('MTS', { value: 1 }, undefined);
    expect(consoleMessages).toHaveBeenLastCalledWith(
      'log',
      'MTS {"value":1} undefined',
    );
    const circular: { self?: unknown } = {};
    circular.self = circular;
    mts.console['debug']?.(circular);
    expect(consoleMessages).toHaveBeenLastCalledWith(
      'debug',
      '[object Object]',
    );
    expect(sent).toEqual([]);
  });
});

it('tells the background thread nothing once the card is being disposed of', () => {
  mts.__WebCoreWasmDispose();
  expect(disposeIntersectionObservers).toHaveBeenCalledTimes(1);
  mts.__OnLifecycleEvent(['late']);
  mts.__WebCoreWasmPublishEvent(undefined, 'late', {});
  expect(mts.__WebCoreWasmUpdateData({}, '', false)).toBeUndefined();
  mts.__WebCoreWasmUpdateGlobalProps({ late: true });
  expect(sent).toEqual([]);
});

// A frame's card runs this module in a child realm, whose host answers no
// startup member: it has what `web-core-wasm:frame-boot` hands
// `__WebCoreWasmInitializeMTS`.
describe('a frame\'s realm', () => {
  it('answers the before-entry record it was handed, the host\'s until a boot hands it another', async () => {
    rstest.resetModules();
    const fresh = await import('../../ts/builtins/main-thread-runtime.ts');
    expect(fresh.__WebCoreWasmNativeModuleEsmsBeforeEntry()).toBe(
      '9:lynx:Echo',
    );
    fresh.__WebCoreWasmInitializeMTS({
      initData: {},
      globalProps: {},
      nativeModuleEsmsBeforeEntry: '10:lynx:Other',
    });
    expect(fresh.__WebCoreWasmNativeModuleEsmsBeforeEntry()).toBe(
      '10:lynx:Other',
    );
    // An initialization that names none leaves it.
    fresh.__WebCoreWasmInitializeMTS({ initData: {}, globalProps: {} });
    expect(fresh.__WebCoreWasmNativeModuleEsmsBeforeEntry()).toBe(
      '10:lynx:Other',
    );
  });
});

// A view whose card bodies are function bodies: boot hands the runtime the
// parameter list the host wrote, and the runtime loads the entry and each
// section synchronously as a function of it, never importing one.
describe('a realm of function bodies', () => {
  let runtime: typeof mtsRuntime;
  const PARAMETERS = '__Card__, lynx, __globalProps';
  const REBIND = `this.rebind(function () { [${PARAMETERS}] = arguments; });`;
  const scope = globalThis as unknown as {
    __webCoreWasmEntrySeen?: () => unknown[];
    __webCoreWasmSectionRuns?: number;
    __webCoreWasmChunkRuns?: (() => unknown[])[];
  };

  beforeAll(async () => {
    rstest.resetModules();
    runtime = await import('../../ts/builtins/main-thread-runtime.ts');
    runtime.__WebCoreWasmInitializeMTS({
      initData: {},
      globalProps: { theme: 'light' },
      entryParameters: PARAMETERS,
    });
  });

  it('names the parameters it was handed, and settles the entry\'s wait once the card is named', async () => {
    expect(runtime.__WebCoreWasmEntryParameters()).toBe(PARAMETERS);
    const answered = runtime.__WebCoreWasmEntryAnswered();
    runtime.__WebCoreWasmInitEntry('app:///function/card.web.bundle');
    await answered;
  });

  it('runs the entry as a function of those parameters, and rebinds what it replaces later', () => {
    hostFiles.set(
      'app:///function/card.web.bundle/root.js',
      `${REBIND} globalThis.__webCoreWasmEntrySeen = () => [__Card__, __globalProps, this];`,
    );
    runtime.__WebCoreWasmRunEntry('app:///function/card.web.bundle/root.js');
    expect(moduleLoads.at(-1)).toEqual([
      'app:///function/card.web.bundle/root.js',
      PARAMETERS,
    ]);
    const seen = scope.__webCoreWasmEntrySeen!;
    expect(seen()[0]).toBe('app:///function/card.web.bundle');
    expect(seen()[1]).toBe(runtime.__globalProps);
    expect((seen()[2] as { rebind?: unknown }).rebind).toBeTypeOf('function');
    runtime.__WebCoreWasmUpdateGlobalProps({ theme: 'dark' });
    expect(seen()[1]).toBe(runtime.__globalProps);
    expect((seen()[1] as { theme: string }).theme).toBe('dark');
    delete scope.__webCoreWasmEntrySeen;
  });

  it('runs a named chunk as it runs the entry, again on every call', () => {
    const url = 'app:///function/card.web.bundle/worklet.js';
    hostFiles.set(
      url,
      `${REBIND} (globalThis.__webCoreWasmChunkRuns ??= []).push(() => [__Card__, __globalProps, this]);`,
    );
    moduleLoads.length = 0;
    expect(runtime.__LoadLepusChunk('worklet', {})).toBe(true);
    expect(runtime.__LoadLepusChunk('worklet', {})).toBe(true);
    expect(moduleLoads).toEqual([[url, PARAMETERS], [url, PARAMETERS]]);
    const runs = scope.__webCoreWasmChunkRuns!;
    expect(runs).toHaveLength(2);
    expect(runs[0]!()[0]).toBe('app:///function/card.web.bundle');
    expect((runs[0]!()[2] as { rebind?: unknown }).rebind).toBeTypeOf(
      'function',
    );
    runtime.__WebCoreWasmUpdateGlobalProps({ theme: 'chunk' });
    for (const run of runs) expect(run()[1]).toBe(runtime.__globalProps);
    delete scope.__webCoreWasmChunkRuns;
  });

  it('loads a section once per URL, with module, exports and the parameters', () => {
    hostFiles.set(
      'app:///function/card.web.bundle/main-thread.js',
      `${REBIND} module.exports =
      {runs: globalThis.__webCoreWasmSectionRuns = (globalThis.__webCoreWasmSectionRuns ?? 0) + 1};`,
    );
    const first = runtime.lynx.loadScript('main-thread', {});
    expect(runtime.lynx.loadScript('/main-thread', {})).toBe(first);
    expect(first).toEqual({ runs: 1 });
    expect(moduleLoads.at(-1)).toEqual([
      'app:///function/card.web.bundle/main-thread.js',
      `module, exports, ${PARAMETERS}`,
    ]);
    delete scope.__webCoreWasmSectionRuns;
  });
});
