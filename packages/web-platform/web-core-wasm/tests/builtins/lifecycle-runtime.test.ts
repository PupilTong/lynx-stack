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
import type * as mtsRuntime from '../../ts/builtins/main-thread-runtime.ts';
import type { Worker } from '../../ts/builtins/worker.ts';
import * as selectorQuery from '../../ts/builtins/selector-query.ts';
import type * as lynxModules from '../../ts/builtins/lynx-modules.ts';
import type * as animationFrame from '../../ts/builtins/animation-frame.ts';
import * as systemInfo from '../../ts/builtins/system-info.ts';
// Answered lazily, as `web-core-wasm:worker` is in native-modules.test.ts: the
// modules table and the animation-frame module import
// `web-core-wasm-internal:host`, whose replacement below is built out of this
// file's own bindings, so neither may be required above them. Both runtimes
// import the one animation-frame instance here, where each realm has its own.
let moduleTable: typeof lynxModules;
let animationFrames: typeof animationFrame;
rstest.mockRequire('web-core-wasm:lynx-modules', () => moduleTable);
rstest.mockRequire('web-core-wasm:animation-frame', () => animationFrames);
rstest.mockRequire('web-core-wasm:system-info', () => systemInfo);
import * as globalEventEmitter from '../../ts/builtins/global-event-emitter.ts';
rstest.mockRequire(
  'web-core-wasm:global-event-emitter',
  () => globalEventEmitter,
);
rstest.mockRequire('web-core-wasm:selector-query', () => selectorQuery);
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
// The BTS half is pure, so the real module stands in for itself; the main
// thread's service is stood in for, since this suite pins only what crosses
// between the two runtimes: the commands it is handed, and the entries its
// sink sends back.
import * as intersectionObserverModule from '../../ts/builtins/intersection-observer-module.ts';
import type { IntersectionSink } from '../../ts/builtins/intersection-observer.ts';
rstest.mockRequire(
  'web-core-wasm:intersection-observer-module',
  () => intersectionObserverModule,
);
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
// The BTS runtime imports the worker realm's global scope for its effect,
// which this suite stands in for on the global itself.
rstest.mockRequire('web-core-wasm:worker', () => ({}));
// This suite drives no native module; the BTS runtime only needs the
// transport to exist, because `callNativeModule` is what its method wrappers
// close over.
rstest.mockRequire(
  'web-core-wasm:native-modules',
  () => ({ callNativeModule: rstest.fn() }),
);
import * as record from '../../ts/builtins/record.ts';
rstest.mockRequire('web-core-wasm:record', () => record);
rstest.mockRequire('web-core-wasm:timers', () => ({}));
rstest.mockRequire('web-core-wasm:abort', () => ({}));
import type * as sectionUrl from '../../ts/builtins/section-url.ts';
import type * as bundleFetch from '../../ts/builtins/bundle-fetch.ts';
import type * as future from '../../ts/builtins/future.ts';
import type * as diagnosticsModule from '../../ts/builtins/diagnostics.ts';
// Answered lazily for the reason `web-core-wasm:lynx-modules` is: all four
// import `web-core-wasm-internal:host`, whose replacement below is built out of
// this file's own bindings. Both runtimes report through the one
// `web-core-wasm:diagnostics`, so every diagnostic of either reaches the two
// recorders below directly.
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
// The runtime reads the view's page data and native module table as it
// evaluates; this view has no page data and one module, `Echo`, declaring one
// method, `ping`.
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
  nativeModuleTable: () => '4:Echo4:ping0:',
  nativeModuleEsmsBeforeEntry: () => '9:lynx:Echo',
  // The two members every synchronous load is written over, stood in for as
  // in lynx-modules.test.ts: Node's own `URL`, and `new Function` for the
  // wrapper the engine compiles a body in.
  resolveModuleUrl: (base: string, specifier: string): string =>
    new URL(specifier, base).href,
  loadModuleSync: (url: string, parameters: string) =>
    loadModuleSync(url, parameters),
  // The one member here that registers a future, which a test settles itself.
  requestModule: (url: string) => moduleRequests.push(url),
  settleFuture: () => undefined,
  // No suite here fetches anything or waits; the runtimes only need these to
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

// The runtime's shared object, which every worker realm of a group holds by
// reference: a sibling view's BTS runs this same runtime against it, so the
// suite stands in for one by reading and writing it directly.
const sharedObject: Record<PropertyKey, unknown> = Object.create(null);
rstest.mockRequire('web-core-wasm-internal:worker', () => ({ sharedObject }));

/** What the mock host serves a load from, by the URL it is asked for. */
const hostFiles = new Map<string, string>();
/** The bodies among them, as the namespace of the module each one is. */
const hostModules = new Map<string, object>();
/** Every load, as the URL and the parameter list it was asked for. */
const moduleLoads: [string, string][] = [];
/** Every URL `requestModule` was asked for. Its length was that future's id. */
const moduleRequests: string[] = [];

function loadModuleSync(url: string, parameters: string) {
  moduleLoads.push([url, parameters]);
  // A body `PageSource` registered: an ES module the engine compiled, linked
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

/**
 * The members of the realm global the two runtimes reach, as this suite
 * installs them on Node's `globalThis`, plus the Lepus methods a test files
 * there for `callLepusMethod` to find.
 */
interface TestScope {
  processData: ((data: unknown, processor: string) => unknown) | undefined;
  renderPage: ((data: unknown, options: unknown) => unknown) | undefined;
  updatePage: ((data: unknown, options: unknown) => unknown) | undefined;
  removeComponents: (() => unknown) | undefined;
  updateGlobalProps: unknown;
  /** Absent in Node; the worker realm installs it, and the BTS test stands in. */
  reportError?: (error: unknown) => void;
  /** What a loaded Lepus chunk calls with the bindings it was given. */
  __webCoreWasmChunkRan?: (...bindings: unknown[]) => void;
  postMessage(message: unknown): void;
  addEventListener(
    name: string,
    callback: (event: { data: unknown }) => void | Promise<void>,
  ): void;
  emptyLepusMethod?: () => undefined;
  slowLepusMethod?: () => Promise<unknown>;
  fastLepusMethod?: () => Promise<null>;
  nestedLepusMethod?: () => unknown;
  rejectedLepusMethod?: () => Promise<never>;
  'method; throw Error("name evaluated")'?: () => unknown;
  failedLepusMethod?: (data: unknown) => unknown;
  inspectLepusData?: (data: unknown) => unknown;
  functionLepusMethod?: (data: unknown) => unknown;
}

/** A message for the background realm, as the transport's own copy of it. */
interface Recorded {
  type?: unknown;
  method?: unknown;
  [field: string]: unknown;
}

const scope = globalThis as unknown as TestScope;
const originalPostMessage = scope.postMessage;
const originalAddEventListener = scope.addEventListener;
let mts: typeof mtsRuntime;
let bts: typeof btsRuntime.lynx;
let registerBundle: typeof btsRuntime.__WebCoreWasmRegisterBundle;
let receiveInBackground: (event: { data: unknown }) => void | Promise<void>;
const toBackground: Recorded[] = [];
const toMain: unknown[] = [];
const worker = Object.assign(new eventTarget.EventTarget(), {
  terminate: rstest.fn(),
  postMessage(message: unknown) {
    // `structuredClone` stands in for the host boundary's structured clone.
    toBackground.push(structuredClone(message) as Recorded);
  },
});

beforeAll(async () => {
  diagnostics = await import('../../ts/builtins/diagnostics.ts');
  sectionUrls = await import('../../ts/builtins/section-url.ts');
  futures = await import('../../ts/builtins/future.ts');
  bundleFetches = await import('../../ts/builtins/bundle-fetch.ts');
  moduleTable = await import('../../ts/builtins/lynx-modules.ts');
  animationFrames = await import('../../ts/builtins/animation-frame.ts');
  mts = await import('../../ts/builtins/main-thread-runtime.ts');
  mts.__WebCoreWasmInitEntry(
    'https://example.test/page/main.js?version=2#entry',
  );
  scope.emptyLepusMethod = () => undefined;
  scope.postMessage = (message: unknown) => {
    toMain.push(structuredClone(message));
  };
  scope.addEventListener = (name: string, callback) => {
    if (name === 'message') receiveInBackground = callback;
  };
  const background = await import(
    '../../ts/builtins/background-thread-runtime.ts'
  );
  bts = background.lynx;
  registerBundle = background.__WebCoreWasmRegisterBundle;
});

afterAll(() => {
  delete scope.emptyLepusMethod;
  scope.postMessage = originalPostMessage;
  scope.addEventListener = originalAddEventListener;
});

function deliverToBackground() {
  return receiveInBackground({ data: toBackground.shift() });
}

async function deliverToMain() {
  worker.dispatchEvent({ type: 'message', data: toMain.shift() });
  // Run the MTS await continuation that sends the reply.
  await Promise.resolve();
  await Promise.resolve();
}

describe('MTS/BTS lifecycle runtime', () => {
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

  it('answers nativeApp.loadScript out of the body it loads under the bundle', () => {
    // All the boot script registers is where the container answered from.
    // Every path of it is a load under that URL: a body `PageSource`
    // registered, whose module default-exported what its `CommonJS` body put
    // in `module.exports`…
    registerBundle('https://cdn.test/app/x.web.bundle');
    hostModules.set('https://cdn.test/app/x.web.bundle/section.js', {
      default: { section: true },
    });
    // …or a path no container carried, which is a plain CommonJS file.
    hostFiles.set(
      'https://cdn.test/app/x.web.bundle/external.js',
      'module.exports = {external: true};',
    );

    const loaded = bts.getNativeApp().loadScript('/section.js');
    expect(loaded.init({ tt: bts.getApp() })).toEqual({ section: true });
    expect(bts.requireModule('/section.js')).toEqual({ section: true });
    expect(bts.requireModule('/external.js')).toEqual({ external: true });
    // `loadScript` feeds no `requireModule` cache, so the body is asked for
    // twice — one URL, one module in the realm, evaluated once.
    expect(moduleLoads.map(([url]) => url)).toEqual([
      'https://cdn.test/app/x.web.bundle/section.js',
      'https://cdn.test/app/x.web.bundle/section.js',
      'https://cdn.test/app/x.web.bundle/external.js',
    ]);
    // Every load asks in one parameter list, which names what a registered
    // body has in scope; background/tests.rs holds it equal to the preamble.
    const lists = new Set(moduleLoads.map(([, parameters]) => parameters));
    expect(lists.size).toBe(1);
    expect([...lists][0]).toMatch(/^module, exports, lynx, /);
  });

  it('loads a module asynchronously on the BTS alone, and reports what nothing catches', async () => {
    registerBundle('https://cdn.test/app/x.web.bundle');
    hostFiles.set(
      'https://cdn.test/app/x.web.bundle/async.js',
      'module.exports = {app: lynx.getApp(), window};',
    );
    reportedErrors.mockClear();
    moduleRequests.length = 0;
    // The worker realm's global `reportError`, which Node does not have.
    const uncaught = rstest.fn();
    scope.reportError = uncaught;
    const answers: unknown[][] = [];
    const thrown = new Error('the callback failed');
    bts.requireModuleAsync('/async.js', (...answer) => {
      answers.push(answer);
      throw thrown;
    });
    expect(moduleRequests).toEqual([
      'https://cdn.test/app/x.web.bundle/async.js',
    ]);
    await new Promise(resolve => setTimeout(resolve, 0));
    futures.__WebCoreWasmSettleFuture(moduleRequests.length, false, undefined);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(answers).toEqual([
      [null, { app: bts.getApp(), window: undefined }],
      [thrown],
    ]);
    expect(uncaught).toHaveBeenCalledExactlyOnceWith(thrown);
    expect(reportedErrors).not.toHaveBeenCalled();

    bts.requireModuleAsync('/absent.js');
    await new Promise(resolve => setTimeout(resolve, 0));
    futures.__WebCoreWasmSettleFuture(
      moduleRequests.length,
      true,
      'cannot load \'/absent.js\'',
    );
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(reportedErrors).toHaveBeenCalledExactlyOnceWith(
      'error',
      expect.stringContaining('cannot load \'/absent.js\''),
    );
    expect(uncaught).toHaveBeenCalledTimes(1);
    delete scope.reportError;
    expect(
      Object.keys(mts.lynx).filter(name => name.startsWith('requireModule')),
    ).toEqual([]);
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

  it('reports a microtask throw before the next job and ignores callback return values', async () => {
    // The worker realm's global `reportError`, which a throw goes to as an
    // uncaught exception does; Node has none, so the test stands one in.
    const reportError = rstest.fn();
    scope.reportError = reportError;
    reportedErrors.mockClear();
    const then = rstest.fn();
    const before = toMain.length;
    const failure = Error('microtask failure');
    bts.queueMicrotask(() => ({ then }));
    bts.queueMicrotask(() => {
      throw failure;
    });
    bts.queueMicrotask(() => bts.reportError('after microtask'));
    await Promise.resolve();
    expect(then).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(reportedErrors.mock.calls).toEqual([['error', 'after microtask']]);
    expect(toMain).toHaveLength(before);
    delete scope.reportError;
  });

  it('asks the host for a frame through requestScriptFrame from both runtimes\' lynx', async () => {
    // What each frame does is `web-core-wasm:animation-frame`'s, and
    // animation-frame.test.ts pins it; this pins that both runtimes hand
    // `lynx.requestAnimationFrame` to it.
    for (
      const runtime of [
        mts,
        await import('../../ts/builtins/background-thread-runtime.ts'),
      ]
    ) {
      expect(runtime.lynx.requestAnimationFrame).toBe(
        animationFrames.requestAnimationFrame,
      );
      expect(runtime.lynx.cancelAnimationFrame).toBe(
        animationFrames.cancelAnimationFrame,
      );
      requestScriptFrame.mockClear();
      const id = runtime.lynx.requestAnimationFrame(() => undefined);
      runtime.lynx.cancelAnimationFrame(id);
      expect(requestScriptFrame.mock.calls).toEqual([[true], [false]]);
    }
  });

  it('queues Context and publish calls together, then replays each late publish hook', async () => {
    const seen: unknown[] = [];
    bts.getCoreContext().addEventListener(
      'custom',
      (event: { data: unknown }) => {
        seen.push(['context', event.data]);
      },
    );
    const contextEvent = {
      type: 'custom',
      data: 0,
      webCoreWasm: 'runtime',
      method: 'callDestroyLifetimeFun',
    };
    mts.__WebCoreWasmPublishEvent(undefined, 'first', { value: 1 });
    mts.lynx.getJSContext().dispatchEvent(contextEvent);
    mts.__WebCoreWasmPublishEvent('component', 'second', { value: 3 });
    contextEvent.data = 2;
    mts.__WebCoreWasmConnectBackground(
      worker as unknown as Worker,
      { seed: 1 },
      'https://example.test/page/background.js',
    );
    // Everything the BTS starts with: the page's data, the entry boot named,
    // this realm's own `SystemInfo` and the host's module table, unread.
    const initialize = toBackground.shift()!;
    expect(initialize).toMatchObject({
      webCoreWasm: 'runtime',
      method: 'initialize',
      updateData: { seed: 1 },
      entry: 'https://example.test/page/background.js',
      nativeModuleTable: '4:Echo4:ping0:',
    });
    expect(initialize['systemInfo']).toEqual(mts.SystemInfo);
    expect(Object.keys(initialize).sort()).toEqual([
      'cacheData',
      'entry',
      'globalProps',
      'initData',
      'method',
      'nativeModuleTable',
      'processorName',
      'systemInfo',
      'updateData',
      'webCoreWasm',
    ]);
    expect(toBackground.map((message) => message.method ?? message.type))
      .toEqual([
        'publishEvent',
        'custom',
        'publicComponentEvent',
      ]);
    expect(toBackground[1]).toEqual({
      type: 'custom',
      data: 0,
      origin: 'CoreContext',
    });
    // What the rest of the connecting job sends — boot's render, whose
    // first-screen event this stands for — goes ahead of `start`, which a
    // microtask the connection queued posts.
    mts.lynx.getJSContext().dispatchEvent({ type: 'rendered', data: 1 });
    await Promise.resolve();
    expect(toBackground.map((message) => message.method ?? message.type))
      .toEqual([
        'publishEvent',
        'custom',
        'publicComponentEvent',
        'rendered',
        'start',
      ]);
    expect(toBackground.splice(3)).toEqual([
      { type: 'rendered', data: 1, origin: 'CoreContext' },
      { webCoreWasm: 'runtime', method: 'start' },
    ]);
    deliverToBackground();
    deliverToBackground();
    deliverToBackground();
    expect(seen).toEqual([['context', 0]]);
    const app = bts.getApp();
    app.publicComponentEvent = function(...args) {
      expect(this).toBe(app);
      seen.push(args);
    };
    app.publishEvent = function(...args) {
      expect(this).toBe(app);
      seen.push(args);
    };
    expect(seen).toEqual([
      ['context', 0],
      ['component', 'second', { value: 3 }],
      ['first', { value: 1 }],
    ]);
    app.publishEvent = function(...args) {
      seen.push(['replacement', ...args]);
    };
    mts.__WebCoreWasmPublishEvent(0, 'third', { value: 4 });
    deliverToBackground();
    expect(seen.at(-1)).toEqual(['replacement', 'third', { value: 4 }]);
    expect(bts.getApp()).toBe(app);
    expect(bts.getNativeApp()).toBe(bts.getNativeApp());
  });

  it('snapshots node requests and removes query callbacks even when they throw', async () => {
    queryNodes.mockImplementation(() => ({
      data: { id: 'target' },
      status: { code: 0, data: 'success' },
    }));
    const callback = rstest.fn(() => {
      throw Error('query callback failed');
    });
    bts.createSelectorQuery().select('#target').fields({ id: true }, callback)
      ?.exec();
    await deliverToMain();
    const reply = toBackground[0];
    expect(() => deliverToBackground()).toThrow('query callback failed');
    receiveInBackground({ data: reply });
    expect(callback).toHaveBeenCalledTimes(1);
    const next = rstest.fn();
    bts.createSelectorQuery().select('#target').fields({ id: true }, next)
      ?.exec();
    await deliverToMain();
    deliverToBackground();
    expect(next).toHaveBeenCalledWith({ id: 'target' }, {
      code: 0,
      data: 'success',
    });
    const before = toMain.length;
    expect(() =>
      bts.createSelectorQuery().select(7 as unknown as string).fields({
        id: true,
      })?.exec()
    ).toThrow('identifier');
    expect(toMain).toHaveLength(before);
  });

  it('posts an element\'s animations to the main thread as node queries, answering lynx-core\'s shapes', () => {
    const before = toMain.length;
    const element = bts.getElementById('view1');
    const keyframes = [
      {
        transform: 'translate(0%, 0%) rotate(0deg)',
        'animation-timing-function': 'linear',
      },
      { transform: 'translate(200px, 0%) rotate(90deg)' },
    ];
    const options = {
      name: 'js-animation-1',
      duration: 5000,
      iterations: Infinity,
      easing: 'linear',
    };
    const animation = element.animate(keyframes, options);
    const second = element.animate([], {});
    // lynx-core's numbering, per realm.
    const first = Number(
      animation.id.replace('__lynx-inner-js-animation-', ''),
    );
    expect(second.id).toBe(`__lynx-inner-js-animation-${first + 1}`);
    expect(animation.effect.target).toBe(element);
    expect(animation.effect.keyframes).toBe(keyframes);
    expect(animation.effect.options).toBe(options);
    animation.pause();
    animation.play();
    animation.cancel();
    element.finishAnimate(second);
    const token = {
      type: 0,
      identifier: '#view1',
      component_id: '',
      first_only: true,
      root_unique_id: undefined,
    };
    expect(toMain.slice(before)).toEqual([
      {
        webCoreWasm: 'runtime',
        method: 'nodeQuery',
        operation: 'animate',
        token,
        id: undefined,
        params: {
          operation: 0,
          id: animation.id,
          keyframes,
          timingOptions: options,
        },
      },
      {
        webCoreWasm: 'runtime',
        method: 'nodeQuery',
        operation: 'animate',
        token,
        id: undefined,
        params: {
          operation: 0,
          id: second.id,
          keyframes: [],
          timingOptions: {},
        },
      },
      ...[[2, animation.id], [1, animation.id], [3, animation.id], [
        4,
        second.id,
      ]].map(([operation, id]) => ({
        webCoreWasm: 'runtime',
        method: 'nodeQuery',
        operation: 'animate',
        token,
        id: undefined,
        params: {
          operation,
          id,
          keyframes: undefined,
          timingOptions: undefined,
        },
      })),
    ]);
    toMain.length = before;
    // A keyframe the transport cannot copy throws at the call, as any post does.
    expect(() => element.animate([{ opacity: () => 1 }], {})).toThrow();
    expect(toMain).toHaveLength(before);
  });

  it('answers a query whose result the transport refuses with status 1', async () => {
    // A function, not a BigInt: the transport carries a BigInt, so what a
    // reply can still fail on is a value the serializer has no encoding for.
    queryNodes.mockImplementationOnce(() => ({
      data: { attribute: { value: () => 7 } },
      status: { code: 0, data: 'success' },
    }));
    const callback = rstest.fn();
    bts.createSelectorQuery().select('#target').fields(
      { attribute: true },
      callback,
    )?.exec();
    await deliverToMain();
    deliverToBackground();
    expect(callback).toHaveBeenCalledWith(null, {
      code: 1,
      data: expect.stringMatching(/clon|serializ|unsupported/i),
    });
  });

  it('replies in query order when the host answers an invoke with a promise', async () => {
    rstest.stubGlobal('LAYOUT_OUTPUT', true);
    const answers: unknown[] = [];
    const record = (answer: unknown): void => {
      answers.push(answer);
    };
    const settlers: ((result: unknown) => void)[] = [];
    queryNodes.mockImplementationOnce(() =>
      new Promise((resolve) => {
        settlers.push(resolve);
      })
    );
    queryNodes.mockImplementationOnce(() => ({ code: 2, data: 'missing' }));
    const query = (selector: string): void => {
      bts.createSelectorQuery().select(selector)
        .invoke({
          method: 'getValue',
          params: {},
          success: record,
          fail: record,
        })?.exec();
    };
    query('#held');
    query('#missing');
    await deliverToMain();
    await deliverToMain();
    expect(toBackground).toEqual([]);
    settlers[0]!({ code: 0, data: 'held' });
    await new Promise((resolve) => setTimeout(resolve));
    deliverToBackground();
    deliverToBackground();
    expect(answers).toEqual(['held', { code: 2, data: 'missing' }]);
    // Nothing is held any more, so a reply leaves in the call again.
    queryNodes.mockImplementationOnce(() => ({ code: 2, data: 'missing' }));
    query('#missing');
    await deliverToMain();
    expect(toBackground).toHaveLength(1);
    deliverToBackground();
  });

  it('answers a held reply the transport refuses with status 1, in its place', async () => {
    rstest.stubGlobal('LAYOUT_OUTPUT', true);
    const refused = { code: 1, data: expect.stringMatching(/clon/i) };
    const answers: unknown[] = [];
    let settle = (_result: unknown): void => {};
    queryNodes.mockImplementationOnce(() =>
      new Promise((resolve) => {
        settle = resolve;
      })
    );
    queryNodes.mockImplementationOnce(() => ({
      data: { attribute: { value: () => 7 } },
      status: { code: 0, data: 'success' },
    }));
    bts.createSelectorQuery().select('#held')
      .invoke({
        method: 'getValue',
        params: {},
        fail: (answer: unknown) => {
          answers.push(answer);
        },
      })?.exec();
    bts.createSelectorQuery().select('#target')
      .fields({ attribute: true }, (data: unknown, status: unknown) => {
        answers.push([data, status]);
      })?.exec();
    await deliverToMain();
    await deliverToMain();
    expect(toBackground).toEqual([]);
    settle({ code: 0, data: () => 7 });
    await new Promise((resolve) => setTimeout(resolve));
    deliverToBackground();
    deliverToBackground();
    expect(answers).toEqual([refused, [null, refused]]);
  });

  it('keeps extra Context properties separate from runtime messages in both directions', async () => {
    const seen: unknown[] = [];
    mts.lynx.getJSContext().addEventListener(
      'protocol-like',
      (event: unknown) => {
        seen.push(['MTS', event]);
      },
    );
    bts.getCoreContext().addEventListener('protocol-like', (event: unknown) => {
      seen.push(['BTS', event]);
    });
    const event = {
      type: 'protocol-like',
      data: 7,
      webCoreWasm: 'runtime',
      method: 'callDestroyLifetimeFun',
    };
    mts.lynx.getJSContext().dispatchEvent(event);
    expect(toBackground[0]).toEqual({
      type: 'protocol-like',
      data: 7,
      origin: 'CoreContext',
    });
    deliverToBackground();
    bts.getCoreContext().dispatchEvent(event);
    expect(toMain[0]).toEqual({
      type: 'protocol-like',
      data: 7,
      origin: 'JSContext',
    });
    await deliverToMain();
    expect(seen).toEqual([
      ['BTS', { type: 'protocol-like', data: 7, origin: 'CoreContext' }],
      ['MTS', { type: 'protocol-like', data: 7, origin: 'JSContext' }],
    ]);
  });

  it('reads the current global property and schedules both reply and callback as Promise jobs', async () => {
    const name = 'method; throw Error("name evaluated")';
    const callback = rstest.fn();
    scope[name] = () => 'before delivery';
    try {
      bts.getNativeApp().callLepusMethod(name, {}, callback);
      scope[name] = function() {
        expect(this).toBe(scope);
        return 'at delivery';
      };
      worker.dispatchEvent({ type: 'message', data: toMain.shift() });
      expect(toBackground).toHaveLength(0);
      await Promise.resolve();
      expect(toBackground[0]).toMatchObject({
        method: 'callLepusMethodResult',
        result: 'at delivery',
      });
      const delivery = deliverToBackground();
      expect(callback).not.toHaveBeenCalled();
      await delivery;
      expect(callback).toHaveBeenCalledWith('at delivery');
    } finally {
      delete scope[name];
    }
  });

  it('awaits returned Promises without blocking later calls or mixing their callbacks', async () => {
    let resolveSlow: (value: unknown) => void = () => {};
    const slow = rstest.fn();
    const fast = rstest.fn();
    scope.slowLepusMethod = () =>
      new Promise(resolve => {
        resolveSlow = resolve;
      });
    scope.fastLepusMethod = async () => null;
    try {
      bts.getNativeApp().callLepusMethod('slowLepusMethod', {}, slow);
      await deliverToMain();
      expect(toBackground).toHaveLength(0);
      bts.getNativeApp().callLepusMethod('fastLepusMethod', {}, fast);
      await deliverToMain();
      await deliverToBackground();
      expect(fast.mock.calls).toEqual([[null]]);
      expect(slow).not.toHaveBeenCalled();
      resolveSlow({ answer: 42 });
      await Promise.resolve();
      await deliverToBackground();
      expect(slow).toHaveBeenCalledWith({ answer: 42 });
    } finally {
      delete scope.slowLepusMethod;
      delete scope.fastLepusMethod;
    }
  });

  it('snapshots at the await continuation rather than draining every nested job', async () => {
    const callback = rstest.fn();
    const result = { value: 0 };
    scope.nestedLepusMethod = () => {
      Promise.resolve().then(() =>
        Promise.resolve().then(() => result.value++)
      );
      return result;
    };
    try {
      bts.getNativeApp().callLepusMethod('nestedLepusMethod', {}, callback);
      await deliverToMain();
      await deliverToBackground();
      expect(result.value).toBe(1);
      expect(callback).toHaveBeenCalledWith({ value: 0 });
    } finally {
      delete scope.nestedLepusMethod;
    }
  });

  it('reports throws and rejected results without invoking success callbacks', async () => {
    const callback = rstest.fn();
    scope.failedLepusMethod = () => {
      throw new TypeError('method failed');
    };
    scope.rejectedLepusMethod = async () => {
      throw new Error('method rejected');
    };
    try {
      for (const name of ['failedLepusMethod', 'rejectedLepusMethod']) {
        bts.getNativeApp().callLepusMethod(name, {}, callback);
        await deliverToMain();
        const reply = toBackground[0];
        await expect(deliverToBackground()).rejects.toThrow(
          /method (failed|rejected)/,
        );
        await receiveInBackground({
          data: { ...reply, error: undefined, result: 'duplicate' },
        });
        expect(callback).not.toHaveBeenCalled();
      }
      bts.getNativeApp().callLepusMethod('rejectedLepusMethod', {});
      await deliverToMain();
      await expect(deliverToBackground()).rejects.toThrow('method rejected');
      bts.getNativeApp().callLepusMethod('absentLepusMethod', {}, callback);
      await deliverToMain();
      await deliverToBackground();
      expect(callback.mock.calls).toEqual([[undefined]]);
    } finally {
      delete scope.failedLepusMethod;
      delete scope.rejectedLepusMethod;
    }
  });

  it('releases callback IDs before a throwing callback or a duplicate reply', async () => {
    const callback = rstest.fn(() => {
      throw new Error('callback failed');
    });
    bts.getNativeApp().callLepusMethod('emptyLepusMethod', {}, callback);
    await deliverToMain();
    const reply = toBackground[0];
    const delivery = deliverToBackground();
    const duplicate = receiveInBackground({ data: reply });
    expect(callback).not.toHaveBeenCalled();
    await expect(delivery).rejects.toThrow('callback failed');
    await duplicate;
    expect(callback).toHaveBeenCalledTimes(1);
    await receiveInBackground({ data: reply });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('ignores primitive RPC arguments and keeps the Worker structured-clone value semantics', async () => {
    const callback = rstest.fn();
    scope.inspectLepusData = (data: unknown) => data;
    try {
      // Native BTS filters a non-object argument before any send, which is
      // what keeps a BigInt, a Symbol or a function from reaching the
      // transport as the whole payload.
      for (
        const data of [
          undefined,
          null,
          false,
          42,
          'text',
          1n,
          Symbol(),
          () => {},
        ]
      ) {
        bts.getNativeApp().callLepusMethod('inspectLepusData', data, callback);
      }
      expect(toMain).toEqual([]);
      // Inside an object, the transport preserves what JSON could not: an
      // `undefined`-valued member, negative zero, the nonfinite numbers,
      // array holes, a BigInt, and a cycle.
      const data = {
        missing: undefined,
        nil: null as null | string,
        negativeZero: -0,
        nan: NaN,
        infinity: Infinity,
        big: 9007199254740993n,
        array: [undefined, null],
        object: { webCoreWasm: 'value', value: ['undefined'] },
        self: undefined as unknown,
      };
      data.self = data;
      bts.getNativeApp().callLepusMethod('inspectLepusData', data, callback);
      // Copied at send time, so this never reaches the other side.
      data.nil = 'changed after send';
      await deliverToMain();
      await deliverToBackground();
      const seen = callback.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(callback.mock.calls).toHaveLength(1);
      expect(Object.hasOwn(seen, 'missing')).toBe(true);
      expect(seen['missing']).toBeUndefined();
      expect(seen['nil']).toBeNull();
      expect(Object.is(seen['negativeZero'], -0)).toBe(true);
      expect(Number.isNaN(seen['nan'])).toBe(true);
      expect(seen['infinity']).toBe(Infinity);
      expect(seen['big']).toBe(9007199254740993n);
      expect(seen['array']).toEqual([undefined, null]);
      expect(seen['object']).toEqual({
        webCoreWasm: 'value',
        value: ['undefined'],
      });
      expect(seen['self']).toBe(seen);
    } finally {
      delete scope.inspectLepusData;
    }
  });

  it('releases callbacks on failed sends and reports refused result values', async () => {
    const callback = rstest.fn();
    // A function is what the transport refuses; a BigInt now crosses.
    expect(() =>
      bts.getNativeApp().callLepusMethod(
        'emptyLepusMethod',
        { value: () => undefined },
        callback,
      )
    ).toThrow();
    const postMessage = scope.postMessage;
    let failedId: number | undefined;
    scope.postMessage = (message: unknown) => {
      failedId = (message as { id?: number }).id;
      throw new Error('send failed');
    };
    try {
      expect(() =>
        bts.getNativeApp().callLepusMethod('emptyLepusMethod', {}, callback)
      ).toThrow('send failed');
      expect(failedId).toBeDefined();
      await receiveInBackground({
        data: {
          webCoreWasm: 'runtime',
          method: 'callLepusMethodResult',
          id: failedId,
          result: 1,
        },
      });
      expect(callback).not.toHaveBeenCalled();
    } finally {
      scope.postMessage = postMessage;
    }
    scope.functionLepusMethod = () => () => undefined;
    try {
      bts.getNativeApp().callLepusMethod('functionLepusMethod', {}, callback);
      await deliverToMain();
      await expect(deliverToBackground()).rejects.toThrow();
      expect(callback).not.toHaveBeenCalled();
    } finally {
      delete scope.functionLepusMethod;
    }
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

  it('isolates the listeners of a Context event arriving from the BTS Worker', () => {
    const jsContext = mts.lynx.getJSContext();
    const order: string[] = [];
    const first = () => {
      order.push('first');
      throw Error('context listener failed');
    };
    const second = () => {
      order.push('second');
    };
    reportedErrors.mockClear();
    jsContext.addEventListener('isolated', first);
    jsContext.addEventListener('isolated', second);
    try {
      // The host entry that delivers the Worker message must see nothing of
      // the throw, and the listener behind it must still run.
      expect(() =>
        worker.dispatchEvent({
          type: 'message',
          data: { type: 'isolated', data: 1, origin: 'CoreContext' },
        })
      ).not.toThrow();
      expect(order).toEqual(['first', 'second']);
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

  it('reports a throwing BTS Context listener in the worker realm and runs the rest', () => {
    // worker-runtime.ts installs the worker realm's reporter, and this suite
    // does not load it (`web-core-wasm:worker` is mocked), so stand in for it
    // with the same function it would install: the realm's `reportError`.
    const reportError = rstest.fn();
    scope.reportError = reportError;
    eventTarget.installExceptionReporter(reportError);
    const coreContext = bts.getCoreContext();
    const order: string[] = [];
    const failure = Error('BTS context listener failed');
    const first = () => {
      order.push('first');
      throw failure;
    };
    const second = () => {
      order.push('second');
    };
    coreContext.addEventListener('bts-isolated', first);
    coreContext.addEventListener('bts-isolated', second);
    try {
      receiveInBackground({
        data: { type: 'bts-isolated', data: 1, origin: 'JSContext' },
      });
      expect(order).toEqual(['first', 'second']);
      expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
    } finally {
      coreContext.removeEventListener('bts-isolated', first);
      coreContext.removeEventListener('bts-isolated', second);
      eventTarget.installExceptionReporter(mts._ReportError);
      delete scope.reportError;
    }
  });

  it('uses full host props, current MTS hooks and native engine-event precedence', () => {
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
    const apply = (data: unknown) =>
      mts.__WebCoreWasmUpdateGlobalProps(JSON.stringify(data));
    const listener = rstest.fn(event => {
      expect(event).toEqual({
        type: '__UpdateGlobalProps',
        data: [mts.lynx.__globalProps],
      });
      expect(toBackground.at(-1)).toEqual({
        webCoreWasm: 'runtime',
        method: 'updateGlobalProps',
        args: [mts.lynx.__globalProps],
      });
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
      toBackground.shift();
      mts.lynx.getEngine().removeEventListener('__UpdateGlobalProps', listener);
      apply({ keep: null });
      expect(hook).toHaveBeenCalledWith(mts.lynx.__globalProps);
      expect(mts.lynx.__globalProps).toMatchObject({ seed: 3, keep: null });
      toBackground.shift();
      scope.updateGlobalProps = 3;
      expect(() => apply({ seed: 4 })).not.toThrow();
      toBackground.shift();
    } finally {
      mts.lynx.getEngine().removeEventListener('__UpdateGlobalProps', listener);
      scope.updateGlobalProps = old;
      mts.__WebCoreWasmInitializeMTS(initial);
    }
  });

  it('processes reload data and enqueues BTS reload before the new MTS first-screen event', () => {
    const oldProcess = scope.processData,
      oldRemove = scope.removeComponents,
      oldUpdate = scope.updatePage;
    const app = bts.getApp();
    const oldReload = app.onAppReload, oldLifecycle = app.OnLifecycleEvent;
    const order: unknown[] = [];
    try {
      scope.processData = (data, processor) => {
        order.push(['process', processor]);
        return { seed: (data as { seed: number }).seed + 1 };
      };
      scope.removeComponents = () => {
        order.push('remove');
      };
      scope.updatePage = (data, options) => {
        order.push(['main', data, options]);
        expect(toBackground.at(-1)).toEqual({
          webCoreWasm: 'runtime',
          method: 'onAppReload',
          args: [{ seed: 3 }, { processorName: '' }],
        });
        mts.__OnLifecycleEvent(['first-screen', {
          seed: (data as { seed: number }).seed,
        }]);
      };
      app.onAppReload = function(...args) {
        expect(this).toBe(app);
        order.push(['background', ...args]);
      };
      app.OnLifecycleEvent = function(...args) {
        order.push(['lifecycle', ...args]);
      };
      mts.__WebCoreWasmReload(JSON.stringify({ seed: 2 }), '');
      deliverToBackground();
      deliverToBackground();
      expect(order).toEqual([
        ['process', ''],
        'remove',
        ['main', { seed: 3 }, {
          resetPageData: false,
          reloadFromJS: false,
          reloadTemplate: true,
          nativeUpdateDataOrder: 0,
        }],
        ['background', { seed: 3 }, { processorName: '' }],
        ['lifecycle', ['first-screen', { seed: 3 }]],
      ]);
      scope.updatePage = () => {};
      for (const ignored of [null, [], 7, undefined]) {
        scope.processData = () => ignored;
        mts.__WebCoreWasmReload(JSON.stringify({ seed: 4 }), '');
        expect(toBackground.shift()).toEqual({
          webCoreWasm: 'runtime',
          method: 'onAppReload',
          args: [{ seed: 4 }, { processorName: '' }],
        });
      }
      const failures = reportedErrors.mock.calls.length;
      scope.processData = () => {
        throw Error('processor failed');
      };
      scope.removeComponents = () => {
        throw Error('removal failed');
      };
      scope.updatePage = () => {
        throw Error('render failed');
      };
      mts.__WebCoreWasmReload(JSON.stringify({ seed: 5 }), '');
      expect(toBackground.shift()).toEqual({
        webCoreWasm: 'runtime',
        method: 'onAppReload',
        args: [{ seed: 5 }, { processorName: '' }],
      });
      expect(reportedErrors.mock.calls.slice(failures).map(call => call[1]))
        .toEqual([
          expect.stringContaining('processor failed'),
          expect.stringContaining('removal failed'),
          expect.stringContaining('render failed'),
        ]);
      const engine = mts.lynx.getEngine(),
        remove = rstest.fn(),
        update = rstest.fn();
      engine.addEventListener('__RemoveComponents', remove);
      engine.addEventListener('__UpdatePage', update);
      try {
        scope.processData = () => ({ seed: 6 });
        const reports = reportedErrors.mock.calls.length;
        mts.__WebCoreWasmReload(JSON.stringify({ seed: 5 }), '');
        expect(reportedErrors.mock.calls).toHaveLength(reports);
        expect(remove).toHaveBeenCalledWith({
          type: '__RemoveComponents',
          data: [],
        });
        expect(update).toHaveBeenCalledWith({
          type: '__UpdatePage',
          data: [
            { seed: 6 },
            expect.objectContaining({ reloadTemplate: true }),
          ],
        });
        expect(toBackground.shift()).toEqual({
          webCoreWasm: 'runtime',
          method: 'onAppReload',
          args: [{ seed: 6 }, { processorName: '' }],
        });
      } finally {
        engine.removeEventListener('__RemoveComponents', remove);
        engine.removeEventListener('__UpdatePage', update);
      }
    } finally {
      scope.processData = oldProcess;
      scope.removeComponents = oldRemove;
      scope.updatePage = oldUpdate;
      if (oldReload) app.onAppReload = oldReload;
      else delete app.onAppReload;
      if (oldLifecycle) app.OnLifecycleEvent = oldLifecycle;
      else delete app.OnLifecycleEvent;
    }
  });

  it('forwards processed update/reset data after MTS delivery, including native fallbacks and reported failures', () => {
    const oldProcess = scope.processData, oldUpdate = scope.updatePage;
    const app = bts.getApp(), oldHook = app.updateCardData;
    const update = rstest.fn();
    const hook = rstest.fn();
    const engine = mts.lynx.getEngine();
    engine.addEventListener('__UpdatePage', update);
    try {
      app.updateCardData = hook;
      scope.updatePage = () => {
        throw Error('engine listener must take precedence');
      };
      const processed = Object.fromEntries([
        ['count', 42],
        ['missing', undefined],
        ['nan', NaN],
        ['negativeZero', -0],
        ['__proto__', { own: true }],
        ['infinity', Infinity],
      ]);
      const process = rstest.fn(() => processed);
      scope.processData = process;
      for (const type of [0, 1]) {
        mts.__WebCoreWasmUpdateData(JSON.stringify({ raw: 7 }), '', type === 1);
        expect(process).toHaveBeenLastCalledWith({ raw: 7 }, '');
        expect(update).toHaveBeenLastCalledWith({
          type: '__UpdatePage',
          data: [processed, {
            resetPageData: type === 1,
            reloadFromJS: false,
            reloadTemplate: false,
            nativeUpdateDataOrder: 0,
          }],
        });
        expect(hook).toHaveBeenCalledTimes(type);
        deliverToBackground();
        expect(hook).toHaveBeenLastCalledWith(structuredClone(processed), {
          type,
          processorName: '',
        });
        const received = hook.mock.calls.at(-1)?.[0];
        // The transport keeps an `undefined`-valued member, where JSON dropped it.
        expect(Object.hasOwn(received, 'missing')).toBe(true);
        expect(received.missing).toBeUndefined();
        expect(Number.isNaN(received.nan)).toBe(true);
        expect(received.infinity).toBe(Infinity);
        expect(Object.is(received.negativeZero, -0)).toBe(true);
        expect(Object.hasOwn(received, '__proto__')).toBe(true);
        expect(received.own).toBeUndefined();
      }
      engine.removeEventListener('__UpdatePage', update);
      scope.updatePage = rstest.fn();
      for (
        const value of [undefined, null, [], false, 7, 'wrong', () => ({})]
      ) {
        scope.processData = () => value;
        mts.__WebCoreWasmUpdateData(JSON.stringify({ raw: 8 }), '', false);
        expect(scope.updatePage).toHaveBeenLastCalledWith(
          { raw: 8 },
          expect.objectContaining({ resetPageData: false }),
        );
        deliverToBackground();
        expect(hook).toHaveBeenLastCalledWith({ raw: 8 }, {
          type: 0,
          processorName: '',
        });
      }
      scope.processData = () => {
        throw Error('update processor failed');
      };
      scope.updatePage = () => {
        throw Error('update renderer failed');
      };
      const errors = reportedErrors.mock.calls.length;
      mts.__WebCoreWasmUpdateData(JSON.stringify({ raw: 9 }), '', true);
      deliverToBackground();
      expect(hook).toHaveBeenLastCalledWith({ raw: 9 }, {
        type: 1,
        processorName: '',
      });
      expect(reportedErrors.mock.calls.slice(errors).map(call => call[1]))
        .toEqual([
          expect.stringContaining('update processor failed'),
          expect.stringContaining('update renderer failed'),
        ]);
    } finally {
      engine.removeEventListener('__UpdatePage', update);
      scope.processData = oldProcess;
      scope.updatePage = oldUpdate;
      if (oldHook) app.updateCardData = oldHook;
      else delete app.updateCardData;
    }
  });

  it('rejects malformed host JSON before invoking hooks or posting Worker messages', () => {
    const oldProcess = scope.processData,
      oldUpdate = scope.updatePage,
      oldRemove = scope.removeComponents;
    const hook = rstest.fn(), props = mts.lynx.__globalProps;
    const queued = toBackground.length;
    scope.processData = hook;
    scope.updatePage = hook;
    scope.removeComponents = hook;
    try {
      expect(() => mts.__WebCoreWasmUpdateData('{', '', false)).toThrow(
        SyntaxError,
      );
      expect(() => mts.__WebCoreWasmUpdateData('{', '', true)).toThrow(
        SyntaxError,
      );
      expect(() => mts.__WebCoreWasmReload('{', '')).toThrow(SyntaxError);
      expect(() => mts.__WebCoreWasmUpdateGlobalProps('{')).toThrow(
        SyntaxError,
      );
      expect(() => mts.__WebCoreWasmSendGlobalEvent('event', '[')).toThrow(
        SyntaxError,
      );
      expect(hook).not.toHaveBeenCalled();
      expect(mts.lynx.__globalProps).toBe(props);
      expect(toBackground).toHaveLength(queued);
    } finally {
      scope.processData = oldProcess;
      scope.updatePage = oldUpdate;
      scope.removeComponents = oldRemove;
    }
  });

  it('selects named MTS processors and preserves raw data/name only in JS processor mode', () => {
    const oldProcess = scope.processData,
      oldRender = scope.renderPage,
      oldUpdate = scope.updatePage,
      oldRemove = scope.removeComponents;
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
        scope.removeComponents = () => {};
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
          mts.__WebCoreWasmUpdateData(
            JSON.stringify({ raw: 5 }),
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
          expect(toBackground.shift()).toEqual({
            webCoreWasm: 'runtime',
            method: 'updateCardData',
            args: [data, { type, processorName: onJS ? 'next' : '' }],
          });
        }
        mts.__WebCoreWasmReload(JSON.stringify({ raw: 7 }), 'reload');
        expect(toBackground.shift()).toEqual({
          webCoreWasm: 'runtime',
          method: 'onAppReload',
          args: [onJS ? { raw: 7 } : { value: 8, name: 'reload' }, {
            processorName: onJS ? 'reload' : '',
          }],
        });
        expect(process.mock.calls.map(call => call[1])).toEqual(
          onJS ? [] : ['initial', 'next', 'next', 'reload'],
        );
      }
    } finally {
      mts.__WebCoreWasmInitializeMTS(initial);
      scope.processData = oldProcess;
      scope.renderPage = oldRender;
      scope.updatePage = oldUpdate;
      scope.removeComponents = oldRemove;
      engine.removeEventListener('__RenderPage', render);
    }
  });

  it('uses native reload argument coercion and snapshots object data at the call', () => {
    const start = toMain.length;
    for (
      const value of [undefined, null, 7, 'data', false, Symbol('ignored'), 1n]
    ) {
      expect(bts.reload(value, 17)).toBeUndefined();
    }
    const data = { seed: 2, nested: { keep: undefined } };
    bts.reload(data);
    data.seed = 9;
    // A cycle crosses now, so it rides the successful send rather than the
    // refusal below.
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    bts.reload(cycle);
    const sent = toMain.splice(start) as { data: { self?: unknown } }[];
    expect(sent.slice(0, 8)).toEqual([
      ...Array(7).fill({
        webCoreWasm: 'runtime',
        method: 'reloadFromJS',
        data: {},
      }),
      {
        webCoreWasm: 'runtime',
        method: 'reloadFromJS',
        data: { seed: 2, nested: {} },
      },
    ]);
    expect(Object.hasOwn(sent[7]!.data as object, 'nested')).toBe(true);
    expect(sent[8]!.data.self).toBe(sent[8]!.data);
    const callback = rstest.fn();
    expect(bts.reload([], callback)).toBeUndefined();
    expect(bts.reload(() => {}, callback)).toBeUndefined();
    // What the transport refuses is a value it has no encoding for. Node's
    // `structuredClone` stand-in throws a DataCloneError where the engine
    // throws a TypeError, so only the refusal itself is asserted.
    const refused: { hook?: unknown } = {};
    refused.hook = () => {};
    expect(() => bts.reload(refused, callback)).toThrow();
    expect(toMain).toHaveLength(start);
    expect(callback).not.toHaveBeenCalled();
  });

  it('delivers a zero-argument BTS reload callback after MTS jobs and first-screen notification', async () => {
    const oldProcess = scope.processData,
      oldRemove = scope.removeComponents,
      oldUpdate = scope.updatePage;
    const app = bts.getApp(),
      oldReload = app.onAppReload,
      oldLifecycle = app.OnLifecycleEvent;
    const order: unknown[] = [];
    const callback = rstest.fn(function(this: unknown, ...args: unknown[]) {
      expect(this).toBeUndefined();
      expect(args).toEqual([]);
      order.push('callback');
    });
    try {
      scope.processData = () => {
        throw Error('BTS reload must not process MTS data');
      };
      scope.removeComponents = () => {
        order.push('remove');
      };
      scope.updatePage = (data, options) => {
        expect(options).toEqual({
          resetPageData: false,
          reloadFromJS: true,
          reloadTemplate: true,
          nativeUpdateDataOrder: 0,
        });
        order.push(['render', data]);
        mts.__OnLifecycleEvent(['reload-first', {
          seed: (data as { seed: number }).seed,
        }]);
        Promise.resolve().then(() => order.push('main job'));
      };
      app.onAppReload = function(...args) {
        expect(this).toBe(app);
        order.push(['background', ...args]);
      };
      app.OnLifecycleEvent = (...args) => {
        order.push(['lifecycle', ...args]);
      };
      expect(bts.reload({ seed: 2 }, callback)).toBeUndefined();
      order.push('returned');
      expect(callback).not.toHaveBeenCalled();
      await deliverToMain();
      expect(order).toEqual([
        'returned',
        'remove',
        ['render', { seed: 2 }],
        'main job',
      ]);
      deliverToBackground();
      deliverToBackground();
      const reply = toBackground.shift();
      receiveInBackground({ data: reply });
      receiveInBackground({ data: reply });
      expect(callback).toHaveBeenCalledTimes(1);
      expect(order.slice(4)).toEqual([
        ['background', { seed: 2 }, { processorName: '' }],
        ['lifecycle', ['reload-first', { seed: 2 }]],
        'callback',
      ]);
      scope.updatePage = () => {
        throw Error('reload render failed');
      };
      const throws = rstest.fn(() => {
        throw Error('reload callback failed');
      });
      bts.reload(null, throws);
      await deliverToMain();
      expect(reportedErrors).toHaveBeenLastCalledWith(
        'error',
        expect.stringContaining('reload render failed'),
      );
      deliverToBackground();
      const failureReply = toBackground.shift();
      expect(() => receiveInBackground({ data: failureReply })).toThrow(
        'reload callback failed',
      );
      expect(() => receiveInBackground({ data: failureReply })).not.toThrow();
      expect(throws).toHaveBeenCalledTimes(1);
    } finally {
      scope.processData = oldProcess;
      scope.removeComponents = oldRemove;
      scope.updatePage = oldUpdate;
      if (oldReload) app.onAppReload = oldReload;
      else delete app.onAppReload;
      if (oldLifecycle) app.OnLifecycleEvent = oldLifecycle;
      else delete app.OnLifecycleEvent;
    }
  });

  it('exposes one BTS event module and directly delivers accepted host argument lists', () => {
    const emitter = bts.getJSModule(
      'GlobalEventEmitter',
    ) as globalEventEmitter.GlobalEventEmitter;
    expect(emitter).toBe(bts.getApp().GlobalEventEmitter);
    expect(emitter).toBe(bts.getApp().getJSModule('GlobalEventEmitter'));
    expect(bts.getJSModule('missing')).toBeUndefined();
    const registered = {};
    bts.registerModule('custom-module', registered);
    expect(bts.getApp().getJSModule('custom-module')).toBe(registered);
    const listener = rstest.fn();
    emitter.addListener('host-event', listener);
    mts.__WebCoreWasmSendGlobalEvent(
      'host-event',
      JSON.stringify([1, { value: 2 }]),
    );
    expect(toBackground).toHaveLength(1);
    deliverToBackground();
    expect(listener).toHaveBeenCalledWith(1, { value: 2 });
    mts.__WebCoreWasmSendGlobalEvent('host-event', '[]');
    deliverToBackground();
    expect(listener.mock.calls).toEqual([[1, { value: 2 }], []]);
    emitter.removeAllListeners('host-event');
  });

  it('sends each exposure record list as the global event\'s one argument, exposure first', () => {
    const emitter = bts.getJSModule(
      'GlobalEventEmitter',
    ) as globalEventEmitter.GlobalEventEmitter;
    const heard = rstest.fn();
    emitter.addListener('exposure', heard);
    emitter.addListener('disexposure', heard);
    const start = toBackground.length;
    const before = Date.now();
    // The records themselves are element-papi.test.ts's: here they only have
    // to reach the BTS as built, with one timestamp per flush.
    type Entry = Parameters<
      typeof mts.__WebCoreWasmSendExposureRecords
    >[0][number];
    const entry = (uid: number) => ({ uid } as unknown as Entry);

    mts.__WebCoreWasmSendExposureRecords([entry(42), entry(43)], [entry(72)]);
    // An empty list is not sent.
    mts.__WebCoreWasmSendExposureRecords([], [entry(73)]);

    const posted = toBackground.slice(start) as {
      name: string;
      args: [{ uid: number; timestamp: number }[]];
    }[];
    expect(
      posted.map(({ name, args }) => [name, args[0].map(({ uid }) => uid)]),
    ).toEqual([
      ['exposure', [42, 43]],
      ['disexposure', [72]],
      ['disexposure', [73]],
    ]);
    const stamps = posted.slice(0, 2).flatMap(({ args }) =>
      args[0].map(({ timestamp }) => timestamp)
    );
    expect(new Set(stamps).size).toBe(1);
    expect(stamps[0]).toBeGreaterThanOrEqual(before);
    expect(stamps[0]).toBeLessThanOrEqual(Date.now());
    expect(posted[0]).toMatchObject({
      webCoreWasm: 'runtime',
      method: 'sendGlobalEvent',
    });
    for (let index = 0; index < 3; index++) deliverToBackground();
    expect(
      heard.mock.calls.map(([list]) =>
        (list as { uid: number }[]).map(({ uid }) => uid)
      ),
    ).toEqual([
      [42, 43],
      [72],
      [73],
    ]);
    emitter.removeAllListeners('exposure');
    emitter.removeAllListeners('disexposure');
  });

  it('switches exposure from either thread\'s lynx, with web-core\'s sendEvent default', async () => {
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

    const start = toMain.length;
    bts.stopExposure();
    bts.stopExposure({ sendEvent: false });
    bts.stopExposure({});
    bts.resumeExposure();
    // Accepted and ignored: nothing is posted for it.
    expect(bts.setObserverFrameRate({ forPageRect: 10, forExposureCheck: 10 }))
      .toBeUndefined();
    expect(toMain.slice(start)).toEqual([
      {
        webCoreWasm: 'runtime',
        method: 'switchExposure',
        on: false,
        sendEvent: true,
      },
      {
        webCoreWasm: 'runtime',
        method: 'switchExposure',
        on: false,
        sendEvent: false,
      },
      {
        webCoreWasm: 'runtime',
        method: 'switchExposure',
        on: false,
        sendEvent: true,
      },
      {
        webCoreWasm: 'runtime',
        method: 'switchExposure',
        on: true,
        sendEvent: true,
      },
    ]);
    for (let index = 0; index < 4; index++) await deliverToMain();
    // Each post runs the realm's own switch, as its own `lynx` does.
    expect(switchExposure.mock.calls).toEqual([
      [false, true],
      [false, false],
      [false, true],
      [true, true],
    ]);
  });

  it('routes lynx.createIntersectionObserver\'s commands to the main thread and its entries back', async () => {
    const start = toMain.length;
    const heard = rstest.fn();
    const created = bts.createIntersectionObserver({ componentId: 'card' }, {
      thresholds: [0.5],
    });
    expect(created.relativeToViewport({ top: 10 })).toBe(created);
    created.observe('#t', heard);
    expect(toMain.slice(start)).toEqual([
      {
        webCoreWasm: 'runtime',
        method: 'intersectionObserver',
        command: {
          type: 'create',
          observerId: 0,
          componentId: 'card',
          options: { thresholds: [0.5], initialRatio: 0, observeAll: false },
        },
      },
      {
        webCoreWasm: 'runtime',
        method: 'intersectionObserver',
        command: {
          type: 'relativeToViewport',
          observerId: 0,
          margins: { left: 0, right: 0, top: 10, bottom: 0 },
        },
      },
      {
        webCoreWasm: 'runtime',
        method: 'intersectionObserver',
        command: {
          type: 'observe',
          observerId: 0,
          selector: '#t',
          callbackId: 0,
        },
      },
    ]);
    for (let index = 0; index < 3; index++) await deliverToMain();
    expect(
      handleIntersectionCommand.mock.calls.map(([command]) => command.type),
    )
      .toEqual(['create', 'relativeToViewport', 'observe']);

    const payload = {
      relativeRect: { left: 0, right: 400, top: 0, bottom: 300 },
      boundingClientRect: { left: 0, right: 100, top: 0, bottom: 80 },
      intersectionRect: { left: 0, right: 100, top: 0, bottom: 80 },
      intersectionRatio: 1,
      isIntersecting: true,
      time: 0,
      observerId: 't',
    };
    intersectionSink!(0, 0, payload);
    const event = toBackground.pop();
    expect(event).toEqual({
      webCoreWasm: 'runtime',
      method: 'intersectionObserverEvent',
      observerId: 0,
      callbackId: 0,
      payload,
    });
    await receiveInBackground({ data: event });
    expect(heard).toHaveBeenCalledExactlyOnceWith(payload);

    created.disconnect();
    expect(toMain.at(-1)).toEqual({
      webCoreWasm: 'runtime',
      method: 'intersectionObserver',
      command: { type: 'disconnect', observerId: 0 },
    });
    await deliverToMain();
    expect(handleIntersectionCommand.mock.calls.at(-1)).toEqual([{
      type: 'disconnect',
      observerId: 0,
    }]);
    intersectionSink!(0, 0, payload);
    await receiveInBackground({ data: toBackground.pop() });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(bts.getApp()._apiList['createIntersectionObserver']).toBe(
      bts.createIntersectionObserver,
    );
    expect(() => Reflect.apply(bts.createIntersectionObserver, undefined, []))
      .toThrow(TypeError);
  });

  it('reports both realms\' diagnostics directly, with severity, values and Error stacks', async () => {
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
    const { console: backgroundConsole } = await import(
      '../../ts/builtins/background-thread-runtime.ts'
    );
    // Both runtimes' bindings are `web-core-wasm:diagnostics`'s, which this suite
    // loads once for the two of them: what the BTS reports goes to the host
    // itself, never to the main thread as a message to forward.
    expect(backgroundConsole).toBe(mts.console);
    expect(bts.reportError).toBe(mts._ReportError);
    bts.reportError(error, { level: 'invalid' });
    bts.reportError(null, { level: 'warning' });
    backgroundConsole['warn']?.('BTS', [1, 2]);
    expect(reportedErrors.mock.calls.slice(2)).toEqual([
      ['error', expect.stringContaining('render failed')],
      ['warn', 'null'],
    ]);
    expect(reportedErrors.mock.calls[2]?.[1]).toContain(error.stack);
    expect(consoleMessages).toHaveBeenLastCalledWith('warn', 'BTS [1,2]');
    const circular: { self?: unknown } = {};
    circular.self = circular;
    mts.console['debug']?.(circular);
    expect(consoleMessages).toHaveBeenLastCalledWith(
      'debug',
      '[object Object]',
    );
    expect(toMain).toHaveLength(0);
  });
});

describe('lynx shared data', () => {
  it('stores the value itself, under a property key, in a store with no prototype', () => {
    const value = { n: 1 };
    bts.setSharedData('user', value);
    value.n = 2;
    expect(bts.getSharedData('user')).toBe(value);
    expect(bts.getSharedData('user')).toEqual({ n: 2 });
    const callback = () => 'stored';
    bts.setSharedData('callback', callback);
    expect(bts.getSharedData('callback')).toBe(callback);
    bts.setSharedData(7, 'seven');
    expect(bts.getSharedData('7')).toBe('seven');
    expect(bts.getSharedData('never set')).toBeUndefined();
    expect(bts.getSharedData('toString')).toBeUndefined();
  });

  it('keeps the store and the observers on the shared object, where a sibling view\'s BTS finds them', () => {
    const store = sharedObject['sharedData'] as Record<string, unknown>;
    const observers = sharedObject['sharedDataObservers'] as unknown[];
    bts.setSharedData('theme', 'dark');
    expect(store['theme']).toBe('dark');
    // What a sibling view's set leaves, and an observer its BTS registered.
    store['fromSibling'] = 'light';
    expect(bts.getSharedData('fromSibling')).toBe('light');
    const siblingObserver = rstest.fn();
    observers.push(siblingObserver);
    bts.setSharedData('theme', 'light');
    expect(siblingObserver).toHaveBeenCalledExactlyOnceWith({ theme: 'light' });
    bts.removeSharedDataObserver(siblingObserver);
    expect(observers).toEqual([]);
  });

  it('calls the observers in order with the value itself, and logs one that throws', () => {
    consoleMessages.mockClear();
    const value = { n: 1 };
    const changes: unknown[] = [];
    const calls: string[] = [];
    const first = (change: { k: unknown }) => {
      calls.push('first');
      changes.push(change.k);
    };
    const throwing = () => {
      calls.push('throwing');
      throw new Error('observer failed');
    };
    const last = () => {
      calls.push('last');
    };
    const observers = [first, 'not a function', throwing, last];
    for (const observer of observers) bts.registerSharedDataObserver(observer);
    bts.setSharedData('k', value);
    expect(calls).toEqual(['first', 'throwing', 'last']);
    expect(changes[0]).toBe(value);
    expect(consoleMessages).toHaveBeenCalledExactlyOnceWith(
      'log',
      'SharedData change and notifyDataChange error info:Error: observer failed',
    );
    for (const observer of observers) bts.removeSharedDataObserver(observer);
  });

  it('logs a second registration of one observer and the removal of an unknown one', () => {
    consoleMessages.mockClear();
    const observer = rstest.fn();
    bts.registerSharedDataObserver(observer);
    bts.registerSharedDataObserver(observer);
    bts.setSharedData('once', 1);
    bts.removeSharedDataObserver(observer);
    bts.removeSharedDataObserver(observer);
    expect(observer).toHaveBeenCalledExactlyOnceWith({ once: 1 });
    expect(consoleMessages.mock.calls).toEqual([
      ['log', 'Subject: Observer has been attached already.'],
      ['log', 'Subject: Nonexistent observer.'],
    ]);
  });
});

it('leaves a BTS worker error to the host, which already reports every one', () => {
  const before = reportedErrors.mock.calls.length;
  expect(() =>
    worker.dispatchEvent({ type: 'error', message: 'BTS entry failed' })
  ).not.toThrow();
  expect(reportedErrors.mock.calls).toHaveLength(before);
});

it('waits for the JS disposal acknowledgement before terminating the Worker', async () => {
  const app = bts.getApp();
  const calls: string[] = [];
  app.callDestroyLifetimeFun = function(...args) {
    expect(this).toBe(app);
    expect(args).toEqual([]);
    calls.push('hook');
    Promise.resolve().then(() => calls.push('job'));
    throw Error('BTS destroy');
  };
  const disposing = mts.__WebCoreWasmDispose();
  expect(disposeIntersectionObservers).toHaveBeenCalled();
  mts.lynx.getEngine().dispatchEvent({ type: '__DestroyLifetime' });
  expect(toBackground).toEqual([{ webCoreWasm: 'runtime', method: 'dispose' }]);
  expect(worker.terminate).not.toHaveBeenCalled();
  // While it disposes, this realm hears nothing its BTS says but the
  // acknowledgement: a Context event, a Lepus call and an exposure switch
  // are all dropped.
  const late = rstest.fn();
  mts.lynx.getJSContext().addEventListener('late', late);
  const lepusCalls = rstest.fn();
  (scope as unknown as Record<string, unknown>)['lateLepusMethod'] = lepusCalls;
  const switches = switchExposure.mock.calls.length;
  worker.dispatchEvent({ type: 'message', data: { type: 'late', data: 1 } });
  worker.dispatchEvent({
    type: 'message',
    data: {
      webCoreWasm: 'runtime',
      method: 'callLepusMethod',
      name: 'lateLepusMethod',
    },
  });
  worker.dispatchEvent({
    type: 'message',
    data: {
      webCoreWasm: 'runtime',
      method: 'switchExposure',
      on: false,
      sendEvent: true,
    },
  });
  await Promise.resolve();
  expect(late).not.toHaveBeenCalled();
  expect(lepusCalls).not.toHaveBeenCalled();
  expect(switchExposure.mock.calls).toHaveLength(switches);
  delete (scope as unknown as Record<string, unknown>)['lateLepusMethod'];
  await deliverToBackground();
  expect(calls).toEqual(['hook', 'job']);
  expect(worker.terminate).not.toHaveBeenCalled();
  // The hook's throw reached the host during the hook; the one message is
  // the disposal acknowledgement.
  expect(reportedErrors).toHaveBeenLastCalledWith(
    'error',
    expect.stringContaining('BTS destroy'),
  );
  await deliverToMain();
  await disposing;
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(toBackground).toHaveLength(0);
});

it('reports a BTS entry that throws and keeps taking messages after it', async () => {
  const runtime = await import(
    '../../ts/builtins/background-thread-runtime.ts'
  );
  const reportError = rstest.fn();
  scope.reportError = reportError;
  const failure = Error('BTS entry failed');
  runtime.__WebCoreWasmStartBTS(() => Promise.reject(failure));
  const received: unknown[] = [];
  const emitter = bts.getJSModule(
    'GlobalEventEmitter',
  ) as globalEventEmitter.GlobalEventEmitter;
  emitter.addListener('after-failure', (value: unknown) => {
    received.push(value);
  });
  // The entry's rejection must not stop the message behind it: all three are
  // delivered before the entry settles, as the Worker queue delivers them.
  const initializing = receiveInBackground({
    data: {
      webCoreWasm: 'runtime',
      method: 'initialize',
      updateData: {},
    },
  });
  const starting = receiveInBackground({
    data: { webCoreWasm: 'runtime', method: 'start' },
  });
  const delivering = receiveInBackground({
    data: {
      webCoreWasm: 'runtime',
      method: 'sendGlobalEvent',
      name: 'after-failure',
      args: [1],
    },
  });
  await initializing;
  await starting;
  await delivering;
  expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(received).toEqual([1]);
  delete scope.reportError;
});

// Last, and on their own MTS instance: the runtime is a module singleton, and
// the disposal test above has already taken this file's instance past
// disposal, after which it sends nothing at all.
describe('a BTS Worker that ended', () => {
  let runtime: typeof mtsRuntime;
  const endedWorker = Object.assign(new eventTarget.EventTarget(), {
    terminate: rstest.fn(),
    postMessage: rstest.fn(),
  });

  beforeAll(async () => {
    // A second boot of the same source. The `web-core-wasm:*` modules it imports are
    // this file's own objects, so its EventTarget, its Context class and its
    // host bindings are the ones every other test here uses.
    rstest.resetModules();
    runtime = await import('../../ts/builtins/main-thread-runtime.ts');
    runtime.__WebCoreWasmConnectBackground(
      endedWorker as unknown as Worker,
      {},
    );
    // Past the `start` the connection queued.
    await Promise.resolve();
    endedWorker.postMessage.mockClear();
    endedWorker.dispatchEvent({ type: '__web-core-wasm:close' });
  });

  it('keeps posting to the ended Worker, where the host drops the message', () => {
    runtime.__OnLifecycleEvent(['lifecycle', 1]);
    runtime.__WebCoreWasmSendGlobalEvent('x', '[]');
    // Nothing was swallowed by an internal queue: both crossed to the Worker,
    // as a browser lets a post to a terminated worker cross and be dropped.
    expect(endedWorker.postMessage.mock.calls).toEqual([
      [{
        type: '__OnLifecycleEvent',
        data: ['lifecycle', 1],
        origin: 'CoreContext',
      }],
      [{
        webCoreWasm: 'runtime',
        method: 'sendGlobalEvent',
        name: 'x',
        args: [],
      }],
    ]);
  });

  it('disposes without a `dispose` no one could answer', async () => {
    await runtime.__WebCoreWasmDispose();
    expect(endedWorker.postMessage).toHaveBeenCalledTimes(2);
    expect(endedWorker.terminate).toHaveBeenCalledTimes(1);
  });
});

// A frame's card runs this module in a child realm, whose host answers no
// startup member: what it posts its own BTS is what `web-core-wasm:frame-boot`
// hands `__WebCoreWasmInitializeMTS`. Its own MTS instance, for the reason the
// suite above has one.
describe('a frame\'s realm', () => {
  let runtime: typeof mtsRuntime;
  const frameWorker = Object.assign(new eventTarget.EventTarget(), {
    terminate: rstest.fn(),
    postMessage: rstest.fn(),
  });

  beforeAll(async () => {
    rstest.resetModules();
    runtime = await import('../../ts/builtins/main-thread-runtime.ts');
  });

  it('posts the native module table it was handed, which it also answers', () => {
    // The host's own, until a boot hands it another.
    expect(runtime.__WebCoreWasmNativeModuleTable()).toBe('4:Echo4:ping0:');
    runtime.__WebCoreWasmInitializeMTS({
      initData: {},
      globalProps: {},
      nativeModuleTable: '5:Other0:0:',
    });
    expect(runtime.__WebCoreWasmNativeModuleTable()).toBe('5:Other0:0:');
    // An initialization that names none leaves it.
    runtime.__WebCoreWasmInitializeMTS({ initData: {}, globalProps: {} });
    expect(runtime.__WebCoreWasmNativeModuleTable()).toBe('5:Other0:0:');
    runtime.__WebCoreWasmConnectBackground(frameWorker as unknown as Worker, {
      label: 'x',
    }, 'app:///cards/child.web.bundle#background-thread');
    expect(frameWorker.postMessage.mock.calls[0]![0]).toMatchObject({
      webCoreWasm: 'runtime',
      method: 'initialize',
      updateData: { label: 'x' },
      entry: 'app:///cards/child.web.bundle#background-thread',
      nativeModuleTable: '5:Other0:0:',
    });
  });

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
  const functionWorker = Object.assign(new eventTarget.EventTarget(), {
    terminate: rstest.fn(),
    postMessage: rstest.fn(),
  });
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
    runtime.__WebCoreWasmUpdateGlobalProps(JSON.stringify({ theme: 'dark' }));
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
    runtime.__WebCoreWasmUpdateGlobalProps(JSON.stringify({ theme: 'chunk' }));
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

  it('tells its BTS that the view\'s bodies are function bodies', () => {
    runtime.__WebCoreWasmConnectBackground(
      functionWorker as unknown as Worker,
      {},
      'app:///function/card.web.bundle#background-thread',
    );
    expect(functionWorker.postMessage.mock.calls[0]![0]).toMatchObject({
      webCoreWasm: 'runtime',
      method: 'initialize',
      functionBodies: true,
    });
  });
});
