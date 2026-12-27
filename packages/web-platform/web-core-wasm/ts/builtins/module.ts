// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { loadModuleSync, resolveModuleUrl } from 'web-core-wasm-internal:host';

// Node's `createRequire` and the `require` it answers, preloaded as the
// `web-core-wasm:module` ESM. Every realm this engine builds has it: the views'
// main-thread realms on one runtime, and each worker realm on the group's
// worker runtime. It is an explicit import — neither `MTS_CHUNK_PREAMBLE`
// nor `BTS_CHUNK_PREAMBLE` carries it.
//
// # What lives here and what lives in the host
//
// The algorithm: the cache, the `module` object, the wrapper call, cycles,
// eviction, `require.resolve`. All of it is ordinary JavaScript, because all
// of it is about values in this realm.
//
// The host has the two steps that are not. `resolveModuleUrl` is the
// normalizer an `import` resolves through, so a `require` and an `import` name
// the same module by the same URL. `loadModuleSync` asks for one URL and
// answers with the source already compiled: the wrapper function of a
// CommonJS file, the parsed value of a JSON one, or the namespace object of
// an ES module — linked and evaluated by that one call, with every `import`
// in its graph loaded through the same host member. Source text never becomes
// a value here, the compile is named by the URL the load answered from, and
// the load parks the job this call runs in — no promise job of this realm's
// runs while it waits. Only a load of the source `requestModule` is delivering
// waits for nothing.
//
// # ES modules, as Node 24 requires them
//
// What a `require` of a module answers is its namespace object, except when
// that namespace has an export named `module.exports`, which is the value
// answered instead: the rule Node added so a file can be written once and
// read either way. Which of the three shapes a source is read as is the
// response URL's own path extension — `.json`, `.mjs`, `.cjs` — and, for
// anything else, what the engine detects the text to be.
//
// Two things a module cannot be required through, both of them the engine's
// refusal rather than this file's: a graph that awaits at its top level,
// which only the job queue could settle (Node's `ERR_REQUIRE_ASYNC_MODULE`),
// and a module of a graph that is still evaluating (Node's
// `ERR_REQUIRE_CYCLE_MODULE`).
//
// # Deviations from Node
//
// There is no file system and no resolution algorithm of Node's: a specifier
// is a URL or a relative reference, a bare name is refused, and there are no
// `node_modules`, no `package.json` `exports`, no extension search and no
// directory index. A specifier that cannot be resolved is a `TypeError`
// carrying the normalizer's message, where Node reports an `Error` with
// `code: "MODULE_NOT_FOUND"`. The shape of a source is decided without the
// nearest `package.json` `"type"`, which there is none of, so a `.js` file is
// read as whichever its own text says. `require.main`, `require.extensions`
// and `module.parent` are absent, an ES module's cache entry holds its
// namespace rather than a `module` object the file could have assigned over,
// and the two refusals above are plain `Error`s without Node's `code`.

/** The parameter list every CommonJS wrapper is compiled with. */
const WRAPPER_PARAMETERS = 'exports, require, module, __filename, __dirname';

/**
 * A cache entry while `require` is still writing it. `RequiredModule` is the
 * read view the same object is handed out as.
 */
interface ModuleEntry extends RequiredModule {
  exports: unknown;
  loaded: boolean;
}

/** What one CommonJS wrapper is called as. */
type Wrapper = (
  exports: unknown,
  require: Require,
  module: RequiredModule,
  filename: string,
  dirname: string,
) => unknown;

/**
 * The realm's one CommonJS cache, shared by every `require` in it.
 *
 * Null-prototype, so a URL that happens to name an `Object.prototype` member
 * is a miss rather than an inherited value, and so a card that deletes a key
 * makes the next `require` load that URL again.
 */
const cache: Record<string, ModuleEntry | undefined> = Object.create(null);

/**
 * A `require` that resolves specifiers against `base`.
 *
 * `base` is checked here, where Node checks it too: a base that is not a
 * string is a `TypeError` at the call rather than at whichever resolution
 * happens to reach the host first.
 */
export function createRequire(base: string): Require {
  if (typeof base !== 'string') {
    throw new TypeError('createRequire expects a URL string');
  }
  function require(specifier: string): unknown {
    return load(resolveUrl(base, specifier));
  }
  return Object.assign(require, {
    resolve(specifier: string): string {
      return resolveUrl(base, specifier);
    },
    cache,
  });
}

/**
 * The URL `specifier` names against `base`, with a refusal as a `TypeError`.
 *
 * Every host member reports a failure as an `InternalError`, so the class a
 * specifier this engine cannot resolve reaches author code as is this realm's
 * to choose, and the normalizer's own message is what it carries.
 */
function resolveUrl(base: string, specifier: string): string {
  try {
    return resolveModuleUrl(base, specifier);
  } catch (error) {
    throw new TypeError(error instanceof Error ? error.message : String(error));
  }
}

/** One already-resolved URL, from the cache or from a load. */
function load(url: string): unknown {
  const cached = cache[url];
  if (cached !== undefined) {
    return cached.exports;
  }
  // The URL asked for is the cache key, `id` and `filename`. The URL the load
  // answered from is what a nested `require` resolves against, what
  // `__filename` is, and what `__dirname` is one resolution away from: a
  // redirect moves the file, not the name it was required by.
  const loaded = loadModuleSync(url, WRAPPER_PARAMETERS);
  if (loaded.kind === 'module') {
    // Linked and evaluated before it was answered, and its exports are live
    // bindings of the namespace: the entry is complete the moment it is made,
    // as a JSON file's is. Node reads an export literally named
    // `module.exports` as the whole of them.
    const namespace = loaded.value as Record<string, unknown>;
    const entry: ModuleEntry = {
      id: url,
      filename: url,
      exports: Object.hasOwn(namespace, 'module.exports')
        ? namespace['module.exports']
        : namespace,
      loaded: true,
    };
    cache[url] = entry;
    return entry.exports;
  }
  if (loaded.kind === 'json') {
    // Parsed before it was answered, and there is no body to run: the entry
    // is complete the moment it is made.
    const parsed: ModuleEntry = {
      id: url,
      filename: url,
      exports: loaded.value,
      loaded: true,
    };
    cache[url] = parsed;
    return parsed.exports;
  }
  const module: ModuleEntry = {
    id: url,
    filename: url,
    exports: {},
    loaded: false,
  };
  // In the cache before the body runs, which is what gives a cycle the
  // exports the other module has so far. A body that throws takes it back
  // out, so the next `require` loads the file again.
  cache[url] = module;
  try {
    (loaded.value as Wrapper).call(
      module.exports,
      module.exports,
      createRequire(loaded.url),
      module,
      loaded.url,
      resolveUrl(loaded.url, './'),
    );
  } catch (error) {
    delete cache[url];
    throw error;
  }
  module.loaded = true;
  // Re-read: the body may have assigned over `module.exports`.
  return module.exports;
}
