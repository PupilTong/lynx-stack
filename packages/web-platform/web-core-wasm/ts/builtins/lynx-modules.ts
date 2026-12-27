// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import {
  loadModuleSync,
  requestModule,
  resolveModuleUrl,
} from 'web-core-wasm-internal:host';
import { Future } from 'web-core-wasm:future';
import { bundlePathURL, sectionURL } from 'web-core-wasm:section-url';

// The compiler factory ABI, and the one way a bundle path becomes a value.
//
// One mechanism, and it is the mechanism MTS's `__LoadLepusChunk` uses: a path
// is a URL this realm builds, and `loadModuleSync` is what loads it, before the
// call returns. There is no table of bodies and no boot-time import loop —
// `requireModule`, `loadScript` and `loadScriptInit` all go through `loadBody`,
// which is what lets them stay synchronous without any source text reaching
// this realm.
//
// `requireModuleAsync` is that same `requireModule`, run after the source has
// arrived. `requestModule` asks for it without waiting, and while the Future
// it answered is delivered the host lends the source to `loadModuleSync`, so
// the load that follows makes no request and parks nothing. Only an import of
// the file's own that this realm does not have yet still parks the job, as
// under `requireModule`; a compiled chunk has none.
//
// What is at that URL is the engine's business (`src/bundle`). A body a
// container carried is an ES module it registered *under* the container's URL —
// a `CommonJS` file's `module.exports` as its default export, a `.json` body as
// the value it is — so a `require` of it answers that default export. In a view
// whose bodies are function bodies it is a `CommonJS` file instead, compiled
// with the same names, and run once per URL as its module would be evaluated
// once. A path no container carried is whatever the host serves, normally a
// plain `CommonJS` file, which is compiled with the names a registered body has
// in scope.
//
// Every container is named by one rule, the page's own and a lazy one alike
// (`section-url.ts`, `src/bundle/section_url.rs`): a manifest path
// as the path it is under the container URL, a section name as an encoded
// `.js` file under it. Only *which* URL is the container differs — the one
// `__WebCoreWasmRegisterBundle` named for an entry, or a lazy container's
// `bundleName` itself. The container is installed by whoever fetched it;
// nothing here fetches one.
const DEFAULT_ENTRY = '__Card__';

/** A specifier that carries its own scheme, and so needs no base at all. */
const ABSOLUTE_URL = /^[A-Za-z][A-Za-z\d+\-.]*:/;

// Compiler modules choose their own export shape and replace module.exports.
// This boundary deliberately carries those JS values without a runtime schema.
type ModuleValue = any;
interface Definition {
  factory: Function;
  hasRun: boolean;
  exports?: ModuleValue;
}

/** What `requireModuleAsync` calls: `(null, exports)`, or `(error)`. */
export type RequireModuleCallback = (
  error: unknown,
  exports?: ModuleValue,
) => void;

/** One `requireModuleAsync` call a load in progress will answer. */
interface Waiter {
  callback: RequireModuleCallback;
  /** Made at the call, so a failed load's stack names that caller. */
  error: Error;
}

export interface LynxModulesOptions {
  /**
   * What a `CommonJS` file has in scope beside `module` and `exports`. The
   * names are the parameters it is compiled with, in this order, and each
   * value is read at every call.
   */
  bindings: readonly (readonly [name: string, read: () => unknown])[];
  /** How this realm reports a `requireModuleAsync` callback that threw. */
  report: (error: unknown) => void;
  /**
   * Whether the view's card bodies are function bodies: then every body is
   * run once per URL, as its ES module is evaluated once in the other form.
   */
  functionBodies: () => boolean;
}

/** The text of something thrown or rejected. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createLynxModules(
  app: ModuleValue,
  lynx: ModuleValue,
  console: ModuleValue,
  { bindings, report, functionBodies }: LynxModulesOptions,
) {
  const globals = globalThis as unknown as { bundleSupportLoadScript: boolean };
  // lynx-core sets this on its own global as it starts.
  globals.bundleSupportLoadScript = true;
  const definitions = new Map<string, Map<string, Definition>>();
  const cache = new Map<string, ModuleValue>();
  const sectionExports = new Map<string, ModuleValue>();
  /** The `requireModuleAsync` loads in progress, by path, as the calls each will answer. */
  const loading = new Map<string, Waiter[]>();
  /** The parameter list the host compiles a `CommonJS` file in. */
  const parameters = ['module', 'exports', ...bindings.map(([name]) => name)]
    .join(', ');
  /** The URL each entry's own template answered from, as its resolution base. */
  const templateUrls = new Map<string, string>();
  /** What each body URL answered, in a view whose bodies are function bodies. */
  const functionBodyExports = new Map<string, ModuleValue>();

  function table<T>(
    registry: Map<string, Map<string, T>>,
    entry: string,
  ): Map<string, T> {
    let result = registry.get(entry);
    if (!result) registry.set(entry, result = new Map());
    return result;
  }
  function define(path: string, factory: Function, entry = DEFAULT_ENTRY) {
    table(definitions, entry || DEFAULT_ENTRY).set(path, {
      factory,
      hasRun: false,
    });
  }
  function relativeRequireFor(path: string) {
    return (requested: string): ModuleValue => {
      const directory = path.match(/(.*)\/([^/]+)?$/)?.[1] || './';
      const parts: string[] = [];
      for (const part of `${directory}/${requested}`.split('/')) {
        if (part === '..') {
          if (!parts.length) throw new Error(`can't find module ${requested}`);
          parts.pop();
        } else if (part && part !== '.') parts.push(part);
      }
      let normalized = parts.join('/');
      if (!normalized.endsWith('.js')) normalized += '.js';
      return require(normalized);
    };
  }
  function argumentsFor(
    path: string,
    module: { exports: ModuleValue },
    params?: ModuleValue,
  ) {
    return [
      relativeRequireFor(path),
      module,
      module.exports,
      app.Card,
      lynx.setTimeout,
      lynx.setInterval,
      lynx.clearInterval,
      lynx.clearTimeout,
      app.NativeModules,
      app._apiList,
      console,
      app.Component,
      params?.ReactLynx,
      app.nativeAppId,
      app.Behavior,
      app.LynxJSBI,
      lynx,
      ...Array(13).fill(undefined),
      lynx.fetch,
      ...Array(6).fill(undefined),
      lynx.requestAnimationFrame,
      lynx.cancelAnimationFrame,
    ];
  }
  function require(path: string, params?: ModuleValue): ModuleValue {
    const entry: string = params?.dynamicComponentEntry || DEFAULT_ENTRY;
    const modules = table(definitions, entry);
    // Only what a chunk's own body has defined: a bundle path is a *load* now,
    // and the body that ran is what calls `tt.define`.
    const record = modules.get(path);
    if (!record) throw new Error(`module ${path} in ${entry} is not defined`);
    if (!record.hasRun) {
      const module = { exports: {} };
      record.hasRun = true;
      record.exports = module.exports;
      const result = record.factory.apply(
        app,
        argumentsFor(path, module, params),
      );
      record.exports = module.exports || result;
    }
    return record.exports;
  }

  /**
   * The container URL `entry` names, or `undefined` for none.
   *
   * **A registered entry** — this page's own, or any other container whose
   * URL `__WebCoreWasmRegisterBundle` named — is that URL. **Any other entry is a
   * lazy container's `bundleName`** — the string `lynx.fetchBundle` was given
   * and echoed back — and is its own container URL, left as it is, rooted or
   * relative: the host resolves the load against the view's base URL, the
   * host resolved the container's fetch against its own, and the page
   * keeps the two bases equal, so both name one URL. The default entry with
   * no URL registered names no container at all.
   */
  function containerURL(entry: string): string | undefined {
    return templateUrls.get(entry)
      ?? (entry === DEFAULT_ENTRY ? undefined : entry);
  }
  /** The container `entry` names, or a `TypeError` naming what needed one. */
  function requireContainer(name: string, entry: string): string {
    const container = containerURL(entry);
    if (container === undefined) {
      throw new TypeError(
        `cannot resolve '${name}': no container URL is registered for '${entry}'`,
      );
    }
    return container;
  }
  /**
   * The URL one bundle path names: an absolute URL as it is, and anything
   * else as a manifest path under `entry`'s container, the string
   * `bundlePathURL` writes — one leading `/` stripped, so `chunk.js` and
   * `/chunk.js` name one file, and a rooted path is a path *inside* the
   * container rather than one at its origin (native's rooting, `js_app.cc`
   * `App::LoadScript`).
   */
  function pathURL(path: string, entry: string): string {
    if (!ABSOLUTE_URL.test(path)) {
      return bundlePathURL(path, requireContainer(path, entry));
    }
    try {
      return resolveModuleUrl(path, path);
    } catch (error) {
      // Every host member reports a failure as an `InternalError`, so which
      // class a path this engine cannot resolve reaches author code as is this
      // realm's to choose, as it is in `web-core-wasm:module`.
      throw new TypeError(messageOf(error));
    }
  }
  /**
   * What one body, loaded and run, answers.
   *
   * The load is the synchronous one a `require` is written over, of the URL
   * its path or section name named. How the source is read is Node's rule, the *response*
   * URL's own extension first and the engine's syntax detection where that
   * says nothing, so three shapes come back:
   *
   * - an **ES module**, which is what a body this container carried is: `ContainerSources` wrote it,
   *   and its default export is `module.exports` for a `.web.bundle` body, the parsed value for a
   *   `.json` one. A hand-written module with no `default` export answers its namespace instead.
   * - **JSON**, the value the host parsed.
   * - a **`CommonJS` file**, which is what a path no container carried normally is: compiled with
   *   `module`, `exports` and the realm's `bindings` as its parameters — every name
   *   `BTS_CHUNK_PREAMBLE` gives a registered body, with the same value — and called with `this`
   *   undefined. As in web-core's wrapper, its top level cannot declare one of those names again
   *   with `let`, `const` or `class`. It answers `module.exports`.
   *
   * What comes back is the answer as it stands, as web-core's
   * `createBundleInitReturnObj` answers `module.exports`: a value that
   * carries an `init` function is not initialized.
   *
   * The load parks the job this call runs in, unless the source it asks for
   * is the one `requireModuleAsync` requested and the host is delivering. The
   * text never becomes a value here. An ES module is evaluated once per realm
   * however often it is asked for; a `CommonJS` file is run by every load, and
   * `requireModule`'s cache is what runs it once.
   */
  function loadBody(url: string): ModuleValue {
    if (!functionBodies()) return runBody(url, undefined);
    if (functionBodyExports.has(url)) return functionBodyExports.get(url);
    const value = runBody(url, undefined);
    functionBodyExports.set(url, value);
    return value;
  }
  /** `loadBody`'s load and run, with `self` as a `CommonJS` file's receiver. */
  function runBody(url: string, self: unknown): ModuleValue {
    const loaded = loadModuleSync(url, parameters);
    if (loaded.kind === 'json') return loaded.value;
    if (loaded.kind === 'module') {
      const namespace = loaded.value as { default?: ModuleValue };
      return Object.hasOwn(namespace, 'default')
        ? namespace.default
        : namespace;
    }
    const module = { exports: {} as ModuleValue };
    (loaded.value as Function).call(
      self,
      module,
      module.exports,
      ...bindings.map(([, read]) => read()),
    );
    return module.exports;
  }
  /**
   * Runs the BTS entry of a view whose bodies are function bodies: a body like
   * any other, with `self` as its receiver, which only the text around a body
   * can read (`web-core-wasm:bts-runtime`'s `entryScope`).
   */
  function runEntry(url: string, self: unknown): void {
    runBody(url, self);
  }
  /**
   * `lynx.requireModule`: the exports of one bundle path, loaded once per
   * realm.
   *
   * The cache key is the bare `path`, the entry no part of it, as in
   * lynx-core (`app.ts` `_$factoryCache`). Nothing is cached until the load
   * has answered, so a path whose body threw is loaded again by the next call.
   *
   * `options` is accepted and ignored. web-core has no fetch timeout at all,
   * and native's is unreachable from here: its `loadScript` binding reads a
   * timeout only from a *number* third argument (`js_app.cc:197-199`), where
   * lynx-core hands it the whole `options` object, so native's own default
   * stands too.
   */
  function requireModule(
    path: string,
    entry = DEFAULT_ENTRY,
    _options?: { timeout?: number },
  ): ModuleValue {
    if (cache.has(path)) return cache.get(path);
    const value = loadBody(pathURL(path, entry));
    cache.set(path, value);
    return value;
  }
  /**
   * `lynx.requireModuleAsync`: `requireModule` of the default entry's `path`,
   * run once its source has arrived, and answered through `callback` as
   * `(null, exports)` or `(error)` (lynx-core's `lynx.ts` and `app.ts`).
   *
   * A path either of the two has loaded is answered inside this call, and
   * what `callback` throws there reaches the caller. Anything else is
   * answered later, a path that names no URL included. A `.json` file is no
   * exception, where native and web-core read one inside the call.
   *
   * A source that cannot be had fails with this call's own `Error`, whose
   * message is the one `requireModule` throws. What the body throws is passed
   * on as it is. Neither is cached, so the next call loads
   * the path again.
   *
   * A call made while the path is loading joins that load, where native would
   * load and run the body twice. The calls are answered in order, after the
   * load is over, so one a callback makes starts a new load after a failure
   * and is answered from the cache after a success.
   */
  function requireModuleAsync(
    path: string,
    callback?: RequireModuleCallback | null,
  ): void {
    callback ??= error => {
      if (error) lynx.reportError(error);
    };
    if (cache.has(path)) {
      callback(null, requireModule(path));
      return;
    }
    const waiter = { callback, error: new Error() };
    const joined = loading.get(path);
    if (joined) {
      joined.push(waiter);
      return;
    }
    loading.set(path, [waiter]);
    void request(path).then(() => {
      runRequested(path);
    }, reason => {
      const message = messageOf(reason);
      for (const failed of takeWaiters(path)) {
        failed.error.message = message;
        fail(failed.callback, failed.error);
      }
    });
  }
  /** Requests the source `path` names. A path that names none rejects too. */
  async function request(path: string): Promise<void> {
    await new Future<undefined>(requestModule(pathURL(path, DEFAULT_ENTRY)));
  }
  /**
   * Runs the body whose source has just arrived and answers its calls.
   *
   * A synchronous `requireModule` may have loaded the path meanwhile. What it
   * cached is then the answer, and nothing is run again.
   */
  function runRequested(path: string) {
    let value: ModuleValue;
    try {
      value = cache.has(path) ? cache.get(path) : requireModule(path);
    } catch (error) {
      for (const { callback } of takeWaiters(path)) fail(callback, error);
      return;
    }
    for (const { callback } of takeWaiters(path)) {
      // Native calls a callback that threw once more, with what it threw
      // (`app.ts`): the compiler's chunk loader rejects through that call
      // when `installChunk` throws.
      try {
        callback(null, value);
      } catch (error) {
        fail(callback, error);
      }
    }
  }
  /** Ends the load of `path` and answers the calls it is to answer. */
  function takeWaiters(path: string): Waiter[] {
    const waiters = loading.get(path) ?? [];
    loading.delete(path);
    return waiters;
  }
  /** Calls `callback` with a failure. What it throws is reported, not thrown. */
  function fail(callback: RequireModuleCallback, error: unknown) {
    try {
      callback(error);
    } catch (thrown) {
      report(thrown);
    }
  }
  /**
   * `nativeApp.loadScript(sourceURL, entryName)`: the `{init}` object web-core
   * answers with (`createChunkLoading.ts` `createBundleInitReturnObj`), whose
   * `init` answers what the body answers — `module.exports`, or the parsed
   * value for JSON.
   *
   * `requireModule`'s cache is not written: lynx-core's `loadScript` does not
   * feed it either, so a `requireModule` of the same path afterwards asks for
   * it again — which is another load, answered from the module this realm
   * already has.
   *
   * The load itself is this call's, not `init`'s, as web-core's is: a raw
   * body has therefore already run by the time `init` is callable. `init`
   * ignores the injection it is handed, this realm having one app object.
   */
  function loadScriptInit(sourceURL: string, entry = DEFAULT_ENTRY) {
    const value = loadBody(pathURL(sourceURL, entry));
    return { init: (_inject?: ModuleValue): ModuleValue => value };
  }
  /**
   * `lynx.loadScript(key, {bundleName})`: one named custom section, answered
   * once per entry, from the section URL `sectionURL` writes under the
   * entry's container.
   *
   * A section is loaded like any other body of its container and answers what
   * any other one does — the module's default export — which
   * is web-core's `createBundleInitReturnObj` result rather than native's
   * Script completion value. Where the two disagree this engine takes
   * web-core's, so a `.web.bundle` section is written `module.exports = …`.
   */
  function loadScript(
    key: string,
    options: { bundleName?: string },
  ): ModuleValue {
    const entry = options.bundleName ?? DEFAULT_ENTRY;
    const cacheKey = `${entry}:${key}`;
    if (sectionExports.has(cacheKey)) return sectionExports.get(cacheKey);
    const value = loadBody(sectionURL(key, requireContainer(key, entry)));
    sectionExports.set(cacheKey, value);
    return value;
  }
  /**
   * One entry's container URL, which every body of that entry hangs under.
   *
   * That is all a bundle is here — its bodies are registered resources the
   * boot script never touches, each loaded by the `requireModule`,
   * `loadScript` or `loadScriptInit` that asks for it. No URL is no
   * container: the default entry registered without one loads nothing but an
   * absolute path.
   */
  function registerTemplateUrl(url: string | undefined, entry = DEFAULT_ENTRY) {
    if (url !== undefined) templateUrls.set(entry, url);
  }
  return {
    define,
    require,
    requireModule,
    requireModuleAsync,
    loadScript,
    loadScriptInit,
    registerTemplateUrl,
    runEntry,
  };
}
