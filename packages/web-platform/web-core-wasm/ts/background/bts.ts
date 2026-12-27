// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm:bts` of a card, in place of the root module of that name in
// `ts/builtins`: the same start, with what web-core's background
// realm has beside the shared built-ins, which leave it to the host. All
// of it is built as the realm is evaluated, before the main-thread script
// renders, and the entry waits for it, as web-core loads no card before its
// modules are ready (`startBackgroundThread.ts:59-93`). A module that cannot
// be imported leaves the entry unrun, as there.
//
// Two of the shared built-ins' ways assume a global of the card's own, which
// here is the scope object (`index.ts`). `web-core-wasm:worker` reports an
// exception by rejecting a promise, which only the Worker would hear of: its
// `reportError` is replaced by the host's, which names the card. And card code
// reads some names off the Worker's global that lynx-core puts there; those are
// set there too, `SystemInfo` by the first card, as web-core does.

import 'web-core-wasm:worker';
import 'web-core-wasm:timers';
import 'web-core-wasm:abort';
import 'web-core-wasm:websocket';
import 'web-core-wasm:event-source';
import {
  __WebCoreWasmStartBTS,
  globDynamicComponentEntry,
  lynx,
  NativeModules,
} from 'web-core-wasm:bts-runtime';
import { createCrossThreadContext } from 'web-core-wasm:cross-thread-context';
import { installExceptionReporter } from 'web-core-wasm:event-target';

import { useConsole } from '../shared/diagnostics.ts';
import { context } from './host/context.ts';
import { enter, reportThrown } from './host/host.ts';
import {
  createNapiLoader,
  fillNativeModules,
  publishNapiLoader,
} from './modules.ts';
import { trackSharedDataObservers } from './shared-data.ts';

const {
  calls,
  cleanups,
  devtoolEvents,
  i18nResources,
  id,
  napiModuleEvents,
  nativeModuleEvents,
  page,
  sharedObject,
} = context;

Object.assign(globalThis, { reportError: reportThrown });
installExceptionReporter(reportThrown);

cleanups.push(trackSharedDataObservers(lynx, sharedObject));
Object.assign(lynx.getNativeApp(), { id });

const devtool = createCrossThreadContext();
devtool.connect(({ type, data }) => {
  context.toMain({ type: 'devtoolEvent', event: { type, data } });
});
let i18nResource: unknown;
Object.assign(lynx, {
  getDevtool: () => devtool,
  getI18nResource: () => i18nResource,
  // web-core's cards read the resource off this object, whose members the
  // built-ins have on `lynx` itself.
  getNativeLynx: () => lynx,
});

const modules = Promise.all([
  createNapiLoader(calls, napiModuleEvents, page.napiModulesMap, reportThrown),
  fillNativeModules(
    NativeModules,
    lynx,
    calls,
    nativeModuleEvents,
    page.nativeModulesMap,
    page.nativeModulesInitData,
    reportThrown,
  ),
]);
// Reported where the entry waits for it.
modules.catch(() => {});

__WebCoreWasmStartBTS(async ({ entry }, importBeforeEntry, evaluate) => {
  const worker = self as unknown as { SystemInfo?: unknown };
  Object.assign(worker, {
    SystemInfo: worker.SystemInfo ?? lynx.SystemInfo,
    bundleSupportLoadScript: true,
    globDynamicComponentEntry,
  });
  for (const specifier of importBeforeEntry) await import(specifier);
  const [napiLoader] = await modules;
  // A card that ended meanwhile has run its cleanups.
  if (context.closed) return;
  cleanups.push(publishNapiLoader(id, napiLoader));
  const replacement = NativeModules['LynxConsoleModule'];
  if (replacement !== undefined) useConsole(replacement as Console);
  try {
    if (entry !== undefined) await evaluate(entry);
  } finally {
    // What web-core starts to hear at `setCard`, once the entry has run.
    devtoolEvents.open(({ type, data }) => {
      enter(() => {
        devtool.receive({ type, data: data ?? {} });
      });
    });
    i18nResources.open((resource) => {
      i18nResource = resource;
      enter(() => {
        lynx.getApp().GlobalEventEmitter.emit('onI18nResourceReady', []);
      });
    });
  }
});
