// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Imported for their effects, first: this module calls
// `scope.addEventListener` and reads the timer globals as it is evaluated,
// so the global scope and the timers are in place before it runs.
import 'web-core-wasm:worker';
import 'web-core-wasm:timers';
import { callNativeModule } from 'web-core-wasm:native-modules';
import type { WorkerGlobalScope } from 'web-core-wasm:worker';
import { splitRecord } from 'web-core-wasm:record';
import {
  type ContextEvent,
  createCrossThreadContext,
} from 'web-core-wasm:cross-thread-context';
import { SelectorQuery, type SendQuery } from 'web-core-wasm:selector-query';
import {
  createIntersectionObserverModule,
  type IntersectionObserver,
  IntersectionObserverManager,
  type IntersectionObserverOptions,
  type IntersectionObserverPayload,
} from 'web-core-wasm:intersection-observer-module';
import {
  createLynxModules,
  type RequireModuleCallback,
} from 'web-core-wasm:lynx-modules';
import {
  type BundleHandle,
  createBundleFetches,
} from 'web-core-wasm:bundle-fetch';
import { GlobalEventEmitter } from 'web-core-wasm:global-event-emitter';
import { console, reportError } from 'web-core-wasm:diagnostics';
import type { TimerGlobals } from 'web-core-wasm:timers';
import {
  cancelAnimationFrame,
  clearAnimationFrames,
  requestAnimationFrame,
} from 'web-core-wasm:animation-frame';
import { createSystemInfo } from 'web-core-wasm:system-info';
import { sharedObject } from 'web-core-wasm-internal:worker';
import {
  bindPipelineTimingFlag,
  generatePipelineId,
  loadModuleSync,
  markLoadTiming,
  markPipelineTiming,
  observePerformance,
  onPipelineStart,
  requestModule,
  takePerformanceEntries,
} from 'web-core-wasm-internal:host';
import { Future } from 'web-core-wasm:future';
import {
  createPerformanceObservers,
  createPipelineHooks,
} from 'web-core-wasm:performance';

const timers = globalThis as unknown as TimerGlobals;

// The web-core-wasm:bts bootstrap and every card body's `BTS_CHUNK_PREAMBLE`
// import this runtime. Like MTS, lynx is a module binding, never a global
// property. The bootstrap installs a message receiver, then returns so Worker
// messages can initialize the runtime before the application entry is imported.
const scope = globalThis as unknown as WorkerGlobalScope;

const coreContext = createCrossThreadContext();

type AppHook = (...args: unknown[]) => unknown;
const emitter = new GlobalEventEmitter();
// `lynx.performance`'s hooks, and its observers over this worker's entries.
const pipelineHooks = createPipelineHooks({
  generatePipelineId,
  onPipelineStart,
  markPipelineTiming,
  bindPipelineTimingFlag,
});
const performanceObservers = createPerformanceObservers(
  { observePerformance, takePerformanceEntries },
  emitter,
  splitRecord,
);
const jsModules = new Map<string, unknown>([['GlobalEventEmitter', emitter]]);
// The `NativeModule`s, as the objects a card calls. The one built in,
// `IntersectionObserverModule`, is here from the start, web-core's: each of its
// calls is a message to the main thread. The page's are one property per module
// the view was built with, assigned over it by `__WebCoreWasmInitializeBTS` out
// of the table the `initialize` message carries, before the entry imports, so a
// page's module of that name replaces the built-in one, as web-core's custom
// modules do (`createNativeModules.ts`). A plain `Worker` is posted no
// `initialize`, so its object holds the built-in module alone. A module the
// host does not have is `undefined` — web-core's answer, a missing key on the
// object `createNativeModules` builds, where native answers `null`.
//
// The property name `nativeModuleProxy` stays although nothing is a Proxy any
// more: it is the name ReactLynx reads (`nativeApp.nativeModuleProxy
// .LynxUIMethodModule`), and renaming it would only break that lookup.
const nativeModules: Record<string, object> = {
  IntersectionObserverModule: createIntersectionObserverModule(command =>
    scope.postMessage({
      webCoreWasm: 'runtime',
      method: 'intersectionObserver',
      command,
    })
  ),
};
// lynx-core's manager, which reads `IntersectionObserverModule` out of
// `nativeModules` at each creation; `lynx.createIntersectionObserver` and
// `app.onIntersectionObserverEvent` below are lynx-core's `App` members over
// it.
const intersectionObservers = new IntersectionObserverManager(nativeModules);

function createIntersectionObserver(
  component: { componentId?: string },
  options?: IntersectionObserverOptions,
): IntersectionObserver {
  // A missing `component` throws here, as lynx-core's destructuring does.
  const { componentId = '' } = component;
  return intersectionObservers.createIntersectionObserver(componentId, options);
}
// The `lynx:<name>` specifiers `initialize`'s table flags to be imported
// before the BTS entry, in table order: empty until it arrives.
let nativeModulesBeforeEntry: readonly string[] = [];
const app: {
  NativeModules: object;
  _apiList: Record<string, unknown>;
  // Names web-core's chunk wrapper passes off the app object
  // (`createBundleInitReturnObj`). Nothing in this realm ever sets one — a
  // card's `Card`/`Component` come from lynx-core, which this engine does not
  // run — so each stays `undefined`, and so does the export
  // `BTS_CHUNK_PREAMBLE` imports it by.
  Card?: unknown;
  Component?: unknown;
  nativeAppId?: unknown;
  Behavior?: unknown;
  LynxJSBI?: unknown;
  define?: Function;
  require?: Function;
  _nativeApp?: object;
  lynx?: object;
  OnLifecycleEvent?: AppHook;
  publishEvent?: AppHook;
  publicComponentEvent?: AppHook;
  callDestroyLifetimeFun?: AppHook;
  updateGlobalProps?: AppHook;
  updateCardData?: AppHook;
  onAppReload?: AppHook;
  processCardConfig?: AppHook;
  _params: {
    initData: unknown;
    updateData: unknown;
    processorName: string;
    cacheData: unknown[];
  };
  GlobalEventEmitter: GlobalEventEmitter;
  registerModule(name: string, value: unknown): void;
  getJSModule(name: string): unknown;
  onIntersectionObserverEvent(
    observerId: number,
    callbackId: number,
    data: IntersectionObserverPayload,
  ): void;
} = {
  NativeModules: nativeModules,
  _apiList: { createIntersectionObserver },
  _params: {
    initData: null,
    updateData: undefined,
    processorName: '',
    cacheData: [],
  },
  GlobalEventEmitter: emitter,
  registerModule(name, value) {
    jsModules.set(name, value);
  },
  getJSModule(name) {
    return jsModules.get(name);
  },
  onIntersectionObserverEvent(observerId, callbackId, data) {
    intersectionObservers.getObserver(observerId)?.invokeCallback(
      callbackId,
      data,
    );
  },
};
const destructionRegistry = new FinalizationRegistry<() => unknown>(callback =>
  callback()
);

// Looked up by the id a `callLepusMethodResult` carries, which a result for
// a call made without a callback lacks.
const callbacks: Map<number | undefined, (result: unknown) => void> = new Map();
let nextCallbackId = 1;

/**
 * What the main thread sends this realm: a runtime call, tagged
 * `webCoreWasm: "runtime"`, or a Context event's public fields, which carry no tag.
 */
type FromMainThread =
  | ({ webCoreWasm: 'runtime'; method: 'initialize' } & InitializeOptions)
  | {
    webCoreWasm: 'runtime';
    method:
      | 'publishEvent'
      | 'publicComponentEvent'
      | 'updateGlobalProps'
      | 'updateCardData'
      | 'onAppReload'
      | 'processCardConfig';
    args: unknown[];
  }
  | { webCoreWasm: 'runtime'; method: 'start' | 'dispose' }
  | {
    webCoreWasm: 'runtime';
    method: 'callLepusMethodResult';
    id?: number;
    result?: unknown;
    error?: { name: string; message: string };
  }
  | {
    webCoreWasm: 'runtime';
    method: 'nodeQueryResult' | 'reloadResult';
    id?: number;
    result?: unknown;
  }
  | {
    webCoreWasm: 'runtime';
    method: 'sendGlobalEvent';
    name: string;
    args: unknown[];
  }
  | {
    webCoreWasm: 'runtime';
    method: 'intersectionObserverEvent';
    observerId: number;
    callbackId: number;
    payload: IntersectionObserverPayload;
  }
  | (ContextEvent & { webCoreWasm?: never });

/**
 * web-core registers these two handlers lazily: an event received before the
 * framework installs its hook waits for that hook. Later calls read the current
 * property because ReactLynx replaces the initial handler during setup.
 */
function createPublishHandler(name: 'publishEvent' | 'publicComponentEvent') {
  let handler: AppHook | undefined;
  let pending: unknown[][] = [];
  async function replay(args: unknown[]) {
    // As in web-core's async RPC receiver, call the current hook immediately,
    // but report a rejection independently so later queued events still run.
    return app[name]?.apply(app, args);
  }
  Object.defineProperty(app, name, {
    get() {
      return handler;
    },
    set(value: AppHook | undefined) {
      handler = value;
      if (typeof value === 'function') {
        const queued = pending;
        pending = [];
        for (const args of queued) {
          void replay(args);
        }
      }
    },
  });
  return (args: unknown[]) => {
    const current = app[name];
    if (typeof current === 'function') {
      current.apply(app, args);
    } else {
      pending.push(args);
    }
  };
}

const publishEvent = createPublishHandler('publishEvent');
const publicComponentEvent = createPublishHandler('publicComponentEvent');

const sendQuery: SendQuery = (operation, token, params, callback) => {
  // These are native BTS argument checks, before any asynchronous delivery.
  if (
    typeof token.identifier !== 'string'
    || typeof token.component_id !== 'string'
  ) {
    throw new TypeError('node identifier and component must be strings');
  }
  let id;
  if (callback) {
    id = nextCallbackId++;
    callbacks.set(id, callback);
  }
  try {
    scope.postMessage({
      webCoreWasm: 'runtime',
      method: 'nodeQuery',
      operation,
      token,
      params,
      id,
    });
  } catch (error) {
    if (id !== undefined) callbacks.delete(id);
    throw error;
  }
};

/**
 * lynx-core's `KeyframeEffect` (`src/modules/animation/effect.ts`): what an
 * element's `animate` was asked for, kept on the `Animation` it answers.
 */
class KeyframeEffect {
  readonly target: AnimationElement;
  readonly keyframes: unknown;
  readonly options: unknown;

  constructor(target: AnimationElement, keyframes: unknown, options: unknown) {
    this.target = target;
    this.keyframes = keyframes;
    this.options = options;
  }
}

/**
 * lynx-core's `Animation` (`src/modules/animation/animation.ts`): its
 * effect, and the name every later operation on it gives the main thread,
 * numbered in this realm from `__lynx-inner-js-animation-0`. Its methods
 * are its element's.
 */
class Animation {
  static count = 0;
  readonly effect: KeyframeEffect;
  readonly id: string;

  constructor(effect: KeyframeEffect) {
    this.effect = effect;
    this.id = `__lynx-inner-js-animation-${Animation.count++}`;
  }

  cancel(): void {
    this.effect.target.cancelAnimate(this);
  }

  pause(): void {
    this.effect.target.pauseAnimate(this);
  }

  play(): void {
    this.effect.target.playAnimate(this);
  }
}

/** What `lynx.createElement` answers: web-core's native element. */
interface NativeElement {
  animate(
    operation: number,
    id: string,
    keyframes?: unknown,
    timingOptions?: unknown,
  ): void;
}

/**
 * lynx-core's `Element` (`src/modules/element/element.ts`), which
 * `lynx.getElementById(id)` answers: the selector `#<id>`, which the main
 * thread resolves at each call, so the element need not exist when this is
 * made. Each method posts one operation and returns at once: START (0) from
 * `animate`, then PLAY (1), PAUSE (2), CANCEL (3) and FINISH (4), each
 * naming the animation by its `id`. web-core's native element has
 * `animate` alone, so lynx-core's `setProperty` is not here either.
 */
class AnimationElement {
  readonly #root: string;
  readonly #selector: string;
  #element: NativeElement | undefined;

  constructor(root: string, id: string) {
    this.#root = root;
    this.#selector = `#${id}`;
  }

  #native(): NativeElement {
    this.#element ??= lynx.createElement(this.#root, this.#selector);
    return this.#element;
  }

  animate(keyframes: unknown, timingOptions: unknown): Animation {
    const element = this.#native();
    const animation = new Animation(
      new KeyframeEffect(this, keyframes, timingOptions),
    );
    element.animate(0, animation.id, keyframes, timingOptions);
    return animation;
  }

  playAnimate(animation: Animation): void {
    this.#native().animate(1, animation.id, undefined, undefined);
  }

  pauseAnimate(animation: Animation): void {
    this.#native().animate(2, animation.id, undefined, undefined);
  }

  cancelAnimate(animation: Animation): void {
    this.#native().animate(3, animation.id, undefined, undefined);
  }

  finishAnimate(animation: Animation): void {
    this.#native().animate(4, animation.id, undefined, undefined);
  }
}

const nativeApp = {
  nativeModuleProxy: nativeModules,
  /**
   * One bundle script, loaded through the host, as the `{init}` object
   * web-core's `createBundleInitReturnObj` answers with: `init` answers the
   * module's exports. It writes neither of `requireModule`'s caches, as
   * lynx-core's own `loadScript` writes neither.
   *
   * `loadScriptAsync` and `readScript` are deliberately absent. The first has
   * one caller, lynx-core's own `requireModuleAsync`, and this engine does
   * not run lynx-core. The second would hand a source's text to JavaScript,
   * which nothing in this engine does.
   */
  loadScript(sourceURL: string, entryName?: string) {
    return modules.loadScriptInit(sourceURL, entryName);
  },
  createJSObjectDestructionObserver(callback: () => unknown): object {
    const observer = {};
    destructionRegistry.register(observer, callback);
    return observer;
  },

  // Native's `nativeApp` names for the four pipeline hooks.
  generatePipelineOptions: pipelineHooks._generatePipelineOptions,
  onPipelineStart: pipelineHooks._onPipelineStart,
  markPipelineTiming: pipelineHooks._markTiming,
  bindPipelineIdWithTimingFlag: pipelineHooks._bindPipelineIdWithTimingFlag,

  callLepusMethod(
    name: string,
    data: unknown,
    callback?: (result: unknown) => void,
  ) {
    if (arguments.length < 2) {
      throw new TypeError('callLepusMethod requires name and data');
    }
    if (typeof name !== 'string') name = '';
    if (data === null || typeof data !== 'object') return;
    let id;
    if (typeof callback === 'function') {
      id = nextCallbackId++;
      callbacks.set(id, callback);
    }
    try {
      scope.postMessage({
        webCoreWasm: 'runtime',
        method: 'callLepusMethod',
        name,
        data,
        id,
      });
    } catch (error) {
      if (id !== undefined) callbacks.delete(id);
      throw error;
    }
  },
};

// web-worker-rpc callbackify invokes callbacks in a Promise continuation.
// Release the ID before scheduling it, so duplicate replies cannot invoke it
// twice.
async function receiveLepusResult(
  message: Extract<FromMainThread, { method: 'callLepusMethodResult' }>,
) {
  const callback = callbacks.get(message.id);
  callbacks.delete(message.id);
  await undefined;
  if (message.error !== undefined) {
    const error = new Error(message.error.message);
    error.name = message.error.name;
    throw error;
  }
  return callback?.(message.result);
}

coreContext.addEventListener(
  '__OnLifecycleEvent',
  (event: { data: unknown }) => {
    app.OnLifecycleEvent?.call(app, event.data);
  },
);

coreContext.connect((event) =>
  scope.postMessage({
    type: event.type,
    data: event.data,
    origin: event.origin,
  })
);
// Only the built-in BTS bootstrap arms initialization. Its first Worker
// message, `initialize`, supplies inputs; the `start` the main thread posts
// after its render loads the entry. The messages behind `initialize` — the
// render's first-screen event among them — are held until the entry has
// evaluated (`evaluateEntry`). Nothing outside this realm waits on that: the
// view is ready once MTS has booted, whatever becomes of the BTS.
let initializeBackground: ((options: InitializeOptions) => void) | undefined;
let startBackground: (() => Promise<void>) | undefined;
let heldMessages: FromMainThread[] | undefined;

function noop() {
  return undefined;
}

/** Delivers the held messages in the order they arrived, once. */
function deliverHeldMessages() {
  const held = heldMessages;
  heldMessages = undefined;
  for (const message of held ?? []) {
    try {
      void receiveMessage(message);
    } catch (error) {
      scope.reportError(error);
    }
  }
}

/**
 * Evaluates the BTS entry and delivers the held messages after it, before any
 * job the entry queued runs: native's `BTSRuntime::OnRuntimeReady` runs its
 * cached tasks right after `LoadApp`, and web-core's `setCard` replays the
 * cached Context events right after lynx-core's `requireModule(entry)`. A
 * framework's listeners exist by then, and its first jobs see what the main
 * thread sent while the entry loaded: ReactLynx hydrates from the first-screen
 * event before its effects run.
 *
 * `import()` evaluates in a job of its own, after the load, so nothing queued
 * from here would run between the evaluation and its jobs. The source is
 * requested ahead and evaluated by `loadModuleSync` in this job instead, with
 * the delivery queued just before it. An entry that `loadModuleSync` does not
 * evaluate synchronously — one that throws, one with top-level await, one
 * whose text is not detected as a module — is imported, and its messages are
 * delivered once that import settles.
 */
async function evaluateEntry(url: string): Promise<void> {
  await new Future<undefined>(requestModule(url));
  let evaluated = false;
  void Promise.resolve().then(() => {
    if (evaluated) deliverHeldMessages();
  });
  if (functionBodies) {
    modules.runEntry(url, entryScope);
    evaluated = true;
    return;
  }
  try {
    evaluated = loadModuleSync(url, '').kind === 'module';
  } catch {
    /* the import below reports it, or waits for its top-level await */
  }
  if (!evaluated) await import(url);
}

/**
 * Whether the view's card bodies are function bodies, as the `initialize`
 * message says. Then the entry is not an ES module: `evaluateEntry` runs it as
 * a function body, synchronously and in its own job, and what it throws
 * propagates as an entry module's rejection does, with the held messages
 * delivered after it.
 */
let functionBodies = false;

/**
 * The receiver a function-body entry is called with. A card body runs in a
 * function nested inside the text the engine wrote, so it never sees this
 * object; the container's BTS boot text, which the engine also wrote,
 * reaches `__WebCoreWasmRegisterBundle` through it, as its module form imports it.
 */
const entryScope = { registerBundle: __WebCoreWasmRegisterBundle };

/**
 * lynx-core's `nativeGlobal.sharedData` and `nativeGlobal.shareDataSubject`,
 * kept where every BTS of the group reaches them: on the runtime's shared
 * object, which is one reference in every worker realm of the group, as
 * lynx-core's JS global is one object for every card of a native group. The
 * first BTS to run makes both; the rest find them. Values are stored as
 * they are, so a view reads the object another set, and an observer
 * registered in one view runs inside a set made in another.
 *
 * The store has a null prototype, so a key such as `toString` reads nothing
 * where lynx-core's `{}` reads `Object.prototype`'s member, and it names no
 * realm's intrinsics. The observer list is lynx-core's `ShareDataSubject`:
 * registration order, a non-function entry kept and skipped, and an
 * observer that throws logged with the rest still called.
 */
const shared = sharedObject as {
  sharedData?: Record<PropertyKey, unknown>;
  sharedDataObservers?: unknown[];
};
const sharedData = shared.sharedData ??= Object.create(null) as Record<
  PropertyKey,
  unknown
>;
const sharedDataObservers = shared.sharedDataObservers ??= [];

function notifySharedDataObservers(change: Record<PropertyKey, unknown>) {
  sharedDataObservers.forEach(observer => {
    if (typeof observer !== 'function') return;
    try {
      observer(change);
    } catch (error) {
      console['log']?.(
        'SharedData change and notifyDataChange error info:' + error,
      );
    }
  });
}

/**
 * Arms this realm as the BTS: the first `initialize` message initializes it,
 * and the `start` message behind it calls `loadEntry` with that
 * `initialize` message, which is where `web-core-wasm:bts` reads the entry's URL
 * from, with the specifiers of the native modules' ES modules the view
 * flagged to be imported before its entry (`lynx:<name>`), in the order the
 * view was given its modules, and with `evaluateEntry`, which loads the entry
 * itself.
 *
 * The two are web-core's worker start message and its
 * `BackgroundThreadStartEndpoint`: the main thread posts `start` after its
 * render, so the entry evaluates with the render's first-screen event
 * already held, and that event is the first thing it hears.
 */
export function __WebCoreWasmStartBTS(
  loadEntry: (
    options: InitializeOptions,
    importBeforeEntry: readonly string[],
    evaluate: (url: string) => Promise<void>,
  ) => Promise<unknown>,
) {
  initializeBackground = options => {
    __WebCoreWasmInitializeBTS(options);
    // Lynx's background load marks: the runtime is up once `initialize`
    // is handled, and the entry loads from `start` until it settles.
    markLoadTiming('loadCoreEnd');
    startBackground = async () => {
      markLoadTiming('loadBackgroundStart');
      try {
        await loadEntry(options, nativeModulesBeforeEntry, evaluateEntry);
      } finally {
        // The view's load waits for this mark, so its entry reaches the
        // observers the entry just created: taken here when it completed now.
        if (markLoadTiming('loadBackgroundEnd')) performanceObservers.deliver();
        // Whatever became of the entry, as web-core's `loadCard` calls
        // `setCard` after an entry that threw.
        deliverHeldMessages();
      }
    };
  };
}

/**
 * The host's `PerformanceReady`: entries this realm's observers receive are
 * ready. Each is emitted as `lynx.performance.onPerformanceEvent`.
 */
export function __WebCoreWasmPerformanceReady() {
  performanceObservers.deliver();
}

scope.addEventListener(
  'message',
  (event: { data: FromMainThread }): void | Promise<void> => {
    const message = event.data;
    // Disposal must remain deliverable while entry imports are outstanding:
    // the released view can no longer provide their resources. Clean up any
    // hook already installed, then acknowledge through the ordinary Worker.
    if (message?.webCoreWasm === 'runtime' && message.method === 'dispose') {
      return dispose();
    }
    if (message?.webCoreWasm === 'runtime' && message.method === 'initialize') {
      const initialize = initializeBackground;
      if (initialize) {
        initializeBackground = undefined;
        heldMessages = [];
        try {
          initialize(message);
        } catch (error) {
          scope.reportError(error);
        }
      }
      return;
    }
    if (message?.webCoreWasm === 'runtime' && message.method === 'start') {
      const start = startBackground;
      if (start) {
        startBackground = undefined;
        // An entry that throws is a worker script that throws: reported at the
        // parent Worker's `error` event, with this realm still up and taking
        // messages, as HTML's "run a worker" leaves it. Nothing waits on the
        // outcome — the messages behind `initialize` are held only until the
        // entry has evaluated.
        start().catch(error => scope.reportError(error));
      }
      return;
    }
    if (heldMessages) {
      heldMessages.push(message);
      return;
    }
    return receiveMessage(message);
  },
);

function receiveMessage(message: FromMainThread): void | Promise<void> {
  if (message?.webCoreWasm !== 'runtime') {
    coreContext.receive(message);
    return;
  }
  switch (message.method) {
    case 'publishEvent':
      publishEvent(message.args);
      break;
    case 'publicComponentEvent':
      publicComponentEvent(message.args);
      break;
    case 'reloadResult':
    case 'nodeQueryResult': {
      const callback = callbacks.get(message.id);
      try {
        callback?.(message.result);
      } finally {
        callbacks.delete(message.id);
      }
      break;
    }
    case 'updateGlobalProps':
    case 'updateCardData':
    case 'onAppReload':
    case 'processCardConfig':
      app[message.method]?.apply(app, message.args);
      break;
    case 'sendGlobalEvent':
      GlobalEventEmitter.emitOrKeep(emitter, message.name, message.args);
      break;
    case 'intersectionObserverEvent':
      app.onIntersectionObserverEvent(
        message.observerId,
        message.callbackId,
        message.payload,
      );
      break;
    case 'callLepusMethodResult':
      return receiveLepusResult(message);
  }
}

async function dispose() {
  clearAnimationFrames();
  // `lynx.reportError`, not the global scope's. That one is reported when this
  // entry's checkpoint returns its rejection, after the `disposed` reply below
  // has been posted, and the main thread terminates this Worker on that reply,
  // so the report would reach no one. This one reaches the host during the
  // call.
  try {
    app.callDestroyLifetimeFun?.call(app);
  } catch (error) {
    lynx.reportError(error);
  }
  // Match web-worker-rpc's await boundary before replying. This does not
  // wait for asynchronous work launched by the framework's synchronous hook.
  await undefined;
  scope.postMessage({ webCoreWasm: 'runtime', method: 'disposed' });
}

// The runtime constants until `initialize` hands this realm the MTS realm's
// own `SystemInfo`, screen included. A plain `Worker` that imports this module
// is posted no `initialize`, and reports the constants alone. The raw BTS
// environment has the same object as a global, beside this export and
// `lynx.SystemInfo`.
export let SystemInfo = createSystemInfo();

// The realm's one console, which `web-core-wasm:worker` also installs as the
// global `console`: a raw BTS entry's import and a bundle body's preamble
// binding name the same object as the global.
export { console };

// The bundle's base URL is registered before the app-service entry loads.
export const lynx = {
  setTimeout: timers.setTimeout,
  setInterval: timers.setInterval,
  clearTimeout: timers.clearTimeout,
  clearInterval: timers.clearInterval,
  Promise: globalThis.Promise,
  queueMicrotask(callback: () => void) {
    if (typeof callback !== 'function') {
      throw new TypeError('queueMicrotask requires a function');
    }
    // A callback that throws is reported the way an uncaught exception is.
    void Promise.resolve().then(() => {
      try {
        callback();
      } catch (error) {
        scope.reportError(error);
      }
    });
  },
  // `web-core-wasm:animation-frame`'s, which runs them on this worker's vsync: IDs
  // and errors stay on BTS, and no MTS message or acknowledgement takes part.
  // A callback that throws is an uncaught exception of this worker realm, as
  // it is in a browser worker: the global scope's `reportError` reports it at
  // the parent `Worker` and to the page, and the frame's other callbacks
  // run.
  requestAnimationFrame,
  cancelAnimationFrame,
  reload(value?: unknown, callback?: unknown) {
    // Native only parses object arguments. Primitives (including null) mean
    // an empty data table; arrays/functions do not produce a reload table.
    let data = {};
    if (typeof value === 'function') return;
    if (value !== null && typeof value === 'object') {
      data = value;
      if (Array.isArray(data)) return;
    }
    let id;
    if (typeof callback === 'function') {
      id = nextCallbackId++;
      callbacks.set(id, () => callback());
    }
    try {
      scope.postMessage({
        webCoreWasm: 'runtime',
        method: 'reloadFromJS',
        data,
        id,
      });
    } catch (error) {
      if (id !== undefined) callbacks.delete(id);
      throw error;
    }
  },
  /**
   * Exposure is detected on the main thread, where the document is, so these
   * two are posts to it, which it runs as its own `lynx` members do: for the
   * elements that realm registered, so a frame's card's BTS stops its card
   * and neither the page nor another card. A stop
   * sends a `disexposure` for every exposed element unless `sendEvent` is
   * false — web-core's `param.sendEvent ?? true`
   * (`background-apis/createNativeModules.ts:27-29`), behind lynx-core's
   * shim, which turns an omitted argument into `{sendEvent: true}`
   * (`lynx-core/src/app/app.ts:402-408`); the main-thread runtime reads its
   * own `lynx.stopExposure` the same way. Neither waits: what they change
   * reaches this realm as the `exposure`/`disexposure` global events.
   */
  stopExposure(options?: { sendEvent?: boolean }) {
    const sendEvent = Boolean(
      (options as { sendEvent?: unknown } | null | undefined)?.sendEvent
        ?? true,
    );
    scope.postMessage({
      webCoreWasm: 'runtime',
      method: 'switchExposure',
      on: false,
      sendEvent,
    });
  },
  resumeExposure() {
    scope.postMessage({
      webCoreWasm: 'runtime',
      method: 'switchExposure',
      on: true,
      sendEvent: true,
    });
  },
  /**
   * Accepted and ignored, posting nothing: the main thread detects exposure
   * in the intersection update each rendering step runs, not on a polling
   * timer whose rate could be set.
   */
  setObserverFrameRate(_options?: unknown) {
    return undefined;
  },
  SystemInfo,
  __initData: {} as unknown,
  __globalProps: {} as unknown,
  getJSModule: app.getJSModule,
  registerModule: app.registerModule,
  // lynx-core sets the same function on `lynx` and in `app._apiList`.
  createIntersectionObserver,
  /**
   * lynx-core's members over the group's store: a set stores the value
   * itself and calls every observer of the group, this view's or another's,
   * before it returns, with `{[key]: value}`.
   */
  setSharedData(dataKey: PropertyKey, dataVal: unknown) {
    sharedData[dataKey] = dataVal;
    notifySharedDataObservers({ [dataKey]: dataVal });
  },
  getSharedData(dataKey: PropertyKey): unknown {
    return sharedData[dataKey];
  },
  registerSharedDataObserver(callback: unknown) {
    if (sharedDataObservers.includes(callback)) {
      console['log']?.('Subject: Observer has been attached already.');
      return;
    }
    sharedDataObservers.push(callback);
  },
  removeSharedDataObserver(callback: unknown) {
    const index = sharedDataObservers.indexOf(callback);
    if (index === -1) {
      console['log']?.('Subject: Nonexistent observer.');
      return;
    }
    sharedDataObservers.splice(index, 1);
  },
  // A leveled diagnostic, reported by this realm directly: no `error` event,
  // and nothing sent to the main thread.
  reportError,

  createSelectorQuery(component?: string) {
    return new SelectorQuery(
      sendQuery,
      error => lynx.reportError(error),
      component,
    );
  },
  /**
   * lynx-core's `getElementById`: an element whose animations run on the
   * main thread, found there by `#<id>` (`AnimationElement`).
   */
  getElementById(id: string): AnimationElement {
    return new AnimationElement('', id);
  },
  /**
   * lynx-core's `createElement`, which its element calls once: web-core's
   * native element (`background-apis/createElement.ts`), whose `animate`
   * posts the operation to the main thread as a node query of `selector`
   * over the page, the one transport every element call of this realm
   * takes. Nothing answers it: the call is done when it is posted, as
   * web-core's `triggerElementMethod` is. `root` is not read, as web-core
   * reads none.
   */
  createElement(_root: string, selector: string): NativeElement {
    const token = {
      type: 0,
      identifier: selector,
      component_id: '',
      first_only: true,
      root_unique_id: undefined,
    };
    return {
      animate(
        operation: number,
        id: string,
        keyframes?: unknown,
        timingOptions?: unknown,
      ) {
        sendQuery('animate', token, {
          operation,
          id,
          keyframes,
          timingOptions,
        });
      },
    };
  },
  getApp() {
    return app;
  },
  getNativeApp() {
    return nativeApp;
  },
  // `options` reaches the modules table and is ignored there; see
  // `requireModule` in `web-core-wasm:lynx-modules` for why native ignores it too.
  requireModule(path: string, entry?: string, options?: { timeout?: number }) {
    return modules.requireModule(path, entry, options);
  },
  requireModuleAsync(path: string, callback?: RequireModuleCallback | null) {
    modules.requireModuleAsync(path, callback);
  },
  loadScript(key: string, options: { bundleName?: string }) {
    return modules.loadScript(key, options);
  },
  // `options` is accepted and ignored, as native ignores it.
  fetchBundle(url: string, _options?: unknown): BundleHandle {
    return bundleFetches.fetchBundle(url, _options);
  },
  getCoreContext() {
    return coreContext;
  },
  /**
   * Lynx's `lynx.performance`: `createObserver` and the four pipeline hooks
   * ReactLynx calls. The `profile*` members are inert until a tracing build
   * exists; the legacy Timing API is not built.
   */
  performance: {
    createObserver: performanceObservers.createObserver,
    ...pipelineHooks,
    profileStart: noop,
    profileEnd: noop,
    profileMark: noop,
    profileFlowId() {
      return 0;
    },
    isProfileRecording() {
      return false;
    },
  },
};

/**
 * This realm's `lynx.fetchBundle`.
 *
 * `later` is a **posted task**, not an inline call: on the background thread
 * native hands a settled fetch to its own mediator, so a callback registered
 * on a handle that has already settled runs after the current task rather
 * than inside it. MTS is the other way round; see `bundle-fetch.ts`.
 */
const bundleFetches = createBundleFetches({
  report: error => {
    scope.reportError(error);
  },
  later: run => {
    lynx.setTimeout(run, 0);
  },
});

/**
 * What a `CommonJS` file no container carried has in scope beside `module`
 * and `exports`: every name `BTS_CHUNK_PREAMBLE` gives a registered body,
 * with the same value.
 *
 * Each value is read at the call that runs the file, because `initialize`
 * replaces `SystemInfo`.
 */
const CHUNK_BINDINGS: [string, () => unknown][] = [
  ['lynx', () => lynx],
  ['lynxCoreInject', () => lynxCoreInject],
  ['NativeModules', () => NativeModules],
  ['console', () => console],
  ['SystemInfo', () => SystemInfo],
  ['Card', () => Card],
  ['Component', () => Component],
  ['nativeAppId', () => nativeAppId],
  ['Behavior', () => Behavior],
  ['LynxJSBI', () => LynxJSBI],
  ['setTimeout', () => setTimeout],
  ['setInterval', () => setInterval],
  ['clearTimeout', () => clearTimeout],
  ['clearInterval', () => clearInterval],
  ['requestAnimationFrame', () => requestAnimationFrame],
  ['cancelAnimationFrame', () => cancelAnimationFrame],
  ...[
    'postMessage',
    'ReactLynx',
    'window',
    'document',
    'frames',
    'location',
    'navigator',
    'localStorage',
    'history',
    'Caches',
    'screen',
    'alert',
    'confirm',
    'prompt',
    'webkit',
    'Reporter',
    'print',
    'global',
  ].map((name): [string, () => unknown] => [name, () => undefined]),
];

const modules = createLynxModules(app, lynx, console, {
  bindings: CHUNK_BINDINGS,
  report: error => {
    scope.reportError(error);
  },
  functionBodies: () => functionBodies,
});
app.define = modules.define;
app.require = modules.require;
app._nativeApp = nativeApp;
app.lynx = lynx;
export const lynxCoreInject = { tt: app };
export const globDynamicComponentEntry = '__Card__';
Object.assign(scope, { globDynamicComponentEntry });

// The rest of web-core's chunk parameter list, as module exports:
// the engine prepends `BTS_CHUNK_PREAMBLE` to every card body it
// registers for this realm — a container's bodies and an XML page's
// background-thread script — and that preamble imports these names from here.
// Each is this realm's value for the parameter of that name web-core's chunk
// wrapper passes (`createBundleInitReturnObj`). `CHUNK_BINDINGS` above passes
// the same values to a `CommonJS` file no container carried.
export const NativeModules = nativeModules;
export const Card = app.Card;
export const Component = app.Component;
export const nativeAppId = app.nativeAppId;
export const Behavior = app.Behavior;
export const LynxJSBI = app.LynxJSBI;
export const setTimeout = lynx.setTimeout;
export const setInterval = lynx.setInterval;
export const clearTimeout = lynx.clearTimeout;
export const clearInterval = lynx.clearInterval;
export { requestAnimationFrame, cancelAnimationFrame };

/**
 * One entry's bundle: its container URL, and nothing else.
 *
 * Every body the container carried is a registered resource of its own, under
 * that URL by the one container rule (`section-url.ts`), and nothing is loaded
 * here — `lynx.requireModule`, `lynx.loadScript` and `nativeApp.loadScript`
 * each build the URL their path names under it and load it synchronously, as
 * MTS's `__LoadLepusChunk` does. No URL means no container, and then only an
 * absolute path loads.
 */
export function __WebCoreWasmRegisterBundle(
  templateUrl?: string,
  entry?: string,
) {
  modules.registerTemplateUrl(templateUrl, entry);
}

/** The page's data, its global props and the processor name. */
interface BackgroundData {
  initData?: unknown;
  updateData?: unknown;
  globalProps?: unknown;
  processorName?: string;
  cacheData?: unknown[];
}

/**
 * What the main thread's `initialize` message opens this realm with: the
 * page's data, the BTS entry's URL — already absolute, `undefined` for a view
 * that named none — the MTS realm's own `SystemInfo`, and the page's
 * modules as the record the host wrote, three fields per module
 * (`readNativeModuleTable`).
 */
interface InitializeOptions extends BackgroundData {
  entry?: string;
  systemInfo?: Record<string, unknown>;
  nativeModuleTable?: string;
  /** Whether the view's card bodies are function bodies rather than ES modules. */
  functionBodies?: boolean;
}

export function __WebCoreWasmInitializeBTS(options: InitializeOptions) {
  const params = options;
  app._params = {
    initData: params.initData ?? null,
    updateData: params.updateData,
    processorName: params.processorName ?? '',
    cacheData: params.cacheData ?? [],
  };
  lynx.__initData = Object.hasOwn(params, 'updateData')
    ? params.updateData
    : params.initData;
  lynx.__globalProps = params.globalProps || {};
  // Into the one object `NativeModules`, `app.NativeModules` and
  // `nativeModuleProxy` all name.
  const table = readNativeModuleTable(params.nativeModuleTable ?? '');
  Object.assign(nativeModules, table.modules);
  nativeModulesBeforeEntry = table.importBeforeEntry;
  SystemInfo = createSystemInfo(params.systemInfo);
  lynx.SystemInfo = SystemInfo;
  // Keep the raw BTS environment consistent with its module binding.
  Object.assign(scope, { SystemInfo });
  functionBodies = params.functionBodies === true;
}

/** What the module table `initialize` carries says, once read. */
export interface NativeModuleTable {
  /** The `NativeModules` members, one object per module. */
  modules: Record<string, object>;
  /**
   * The specifiers, `lynx:<name>`, of the modules whose BTS ES module the
   * BTS imports before its entry, in table order.
   */
  importBeforeEntry: string[];
}

/**
 * The module table `initialize` carries, as the host wrote it: three record
 * fields per module — its name, its method names joined with commas, and what
 * its BTS ES module is: empty for none, `esm` for one that loads when
 * something imports `lynx:<name>`, `esm-before-entry` for one the BTS imports
 * before its entry.
 *
 * Every declared method, and nothing else: a method a module did not declare
 * is `undefined`, which is what native answers for one its module does not
 * carry. Each returns `undefined` — a module answers through the callbacks
 * among its arguments, never through a return value.
 */
export function readNativeModuleTable(table: string): NativeModuleTable {
  const fields = splitRecord(table);
  const modules: Record<string, object> = {};
  const importBeforeEntry: string[] = [];
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const name = fields[index]!;
    const methods = fields[index + 1]!;
    modules[name] = Object.fromEntries(
      (methods === '' ? [] : methods.split(',')).map(
        method => [
          method,
          (...args: unknown[]) => callNativeModule(name, method, args),
        ],
      ),
    );
    if (fields[index + 2] === 'esm-before-entry') {
      importBeforeEntry.push(`lynx:${name}`);
    }
  }
  return { modules, importBeforeEntry };
}

__WebCoreWasmInitializeBTS({});
