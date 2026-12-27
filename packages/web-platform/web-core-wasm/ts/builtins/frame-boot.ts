// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The `web-core-wasm:frame-boot` ESM: a nested card's main-thread boot, inside
// the `ShadowRealm` child `web-core-wasm:frame` created for a `frame` element.
//
// It is the page's own boot, in the page's order, minus the `Document`: the
// child shares the page realm's document, and its page is the nested page
// the `frame` element built in its shadow root. Like the page's, it loads
// the card's `root` — an import, or in a view of function bodies a
// synchronous load — after the native modules' MTS ES modules the view
// flagged to be imported before an entry, so a card behaves the same in a
// frame as it does as a page. A wrapped function cannot answer a promise, so
// `boot` reports its end through the parent's `done`, as `dispose` does.
//
// Every `await` is a turn in which the parent can let go of the card. Boot
// then stops, so no BTS is connected for a card that is gone and nothing
// renders into a nested page the parent may have freed; `dispose` waits for
// no boot.
//
// Once the entry has loaded, a throwing one included, the boot dispatches the
// frame's `load` at the nested page, bubbling and composed, so the parent hears
// it retargeted to the frame. It is web-core's event
// (`dispatchLynxViewLoadEvent`), not cancelable here, at native's time
// (`FrameElement::SendLoadEvent`, before the nested instance renders). Native's
// does not bubble and is also sent for a failed fetch, with a Lepus
// `frameLoaded` event; those two are not built, so a failed boot dispatches
// nothing. A listener of the parent runs inside the dispatch and can let go of
// this card, and then boot stops there. The card has a background thread of its
// own, as a frame's card has in native and in web-core; the worker is this
// realm's, and the host keeps this realm while it runs.
//
// The `loadmetrics` event's `detail` is native's
// (`buildFrameLoadMetricsDetail`). `mode` is always `"standard"` because this
// engine has no embedded mode, and it is sent for every card load because
// native attaches its `FramePerformanceClient` to every frame's render.
// The card's exposure is its own: its BTS hears and stops its own elements
// alone. On `dispose` the card sends its exposed elements a last `disexposure`,
// as native's card does when it is torn down, and waits for this realm's next
// flush of records to reach the card's BTS before it disposes of the BTS. The
// parent's `resetFrame`, in `done`, frees the nested page, so this realm's page
// root then names a freed node: nothing on the way to `closeRealm` may read it,
// which is why `__DestroyLifetime` runs before `done` and what the BTS says
// meanwhile is ignored.
//
// `web-core-wasm:main-thread` evaluates `web-core-wasm:element` ahead of
// `web-core-wasm:runtime`, which reads its exports: the two import each other,
// and `bundles.json` lists `web-core-wasm:runtime` first in the bundle, which
// is what gives that order.

import {
  _ReportError,
  __WebCoreWasmConnectBackground,
  __WebCoreWasmDispose,
  __WebCoreWasmInitEntry,
  __WebCoreWasmInitializeMTS,
  __WebCoreWasmRunEntry,
  __WebCoreWasmProcessInitData,
  __WebCoreWasmRenderPage,
  __WebCoreWasmUpdateData,
  __WebCoreWasmUpdateGlobalProps,
  lynx,
} from 'web-core-wasm:runtime';
import {
  __WebCoreWasmAfterExposureRecords,
  __WebCoreWasmSwitchExposure,
  __WebCoreWasmUsePageRoot,
  __CreateEvent,
  __DispatchEvent,
  __FlushElementTree,
  __GetPageElement,
} from 'web-core-wasm:element';
import { __WebCoreWasmCloseFrames } from 'web-core-wasm:frame';
import {
  __WebCoreWasmBackgroundWorker,
  __WebCoreWasmWorkerKey,
} from 'web-core-wasm-internal';
import {
  adoptStyleSheet,
  closeRealm,
  framePage,
  hasStyleSheet,
  markLoadTiming,
  parentNode,
} from 'web-core-wasm-internal:host';
import { splitRecord } from 'web-core-wasm:record';
import {
  backgroundThreadURL,
  bundleStyleSheetURL,
  sectionURL,
} from 'web-core-wasm:section-url';

/**
 * Whether `dispose` has run: the frame let go of this card, which a listener
 * of the parent's can do from inside `boot`'s `load` dispatch, and the parent
 * can do in any turn `boot` awaits.
 */
let disposed = false;

/** The frame's `src` as written, which `loadmetrics` names: set by `boot`. */
let frameSrc = '';

/**
 * Boots the card at `url` into the frame `frameId`, and calls `done` with
 * whether boot ran through: `false` for a failure, which is reported here
 * already, and for a card the frame let go of while it booted. A `done` that
 * throws is reported here.
 *
 * Every argument but `done` is a primitive, because only primitives and
 * functions cross into a `ShadowRealm`'s wrapped function, and a function
 * crosses as a wrapped function of the parent's. `url` is the container URL
 * — the frame's `src` resolved against the view's base — and becomes this
 * realm's `__Card__`, the `bundleName` every `chunkURL` and `styleSheetURL`
 * of the card is written from and the base its workers resolve against — so
 * they name the URLs the container's installer registered under the same
 * string. `src` is the frame's `src` as written, which the frame's `load`
 * names. `nativeModuleTable` is the view's, as the parent realm holds it, and
 * `beforeEntry` the record of the `lynx:<name>` MTS ES modules the view
 * flagged to be imported before an entry. `entryParameters` is the parent's
 * (`__WebCoreWasmEntryParameters`): defined when the view's card bodies are
 * function bodies, in which case the `root` is loaded synchronously as one
 * rather than imported.
 *
 * Boot returns at its first `await`; the rest runs as the imports settle.
 */
export function boot(
  frameId: number,
  url: string,
  src: string,
  initDataJson: string,
  globalPropsJson: string,
  systemInfoJson: string,
  nativeModuleTable: string,
  beforeEntry: string,
  entryParameters: string | undefined,
  done: (booted: boolean) => void,
): void {
  frameSrc = src;
  void run(
    frameId,
    url,
    src,
    initDataJson,
    globalPropsJson,
    systemInfoJson,
    nativeModuleTable,
    beforeEntry,
    entryParameters,
  )
    .then(booted => {
      done(booted);
    })
    .catch(error => {
      _ReportError(error);
    });
}

/**
 * `boot`'s steps, answering what `done` is told.
 *
 * The flagged modules and then the card's `root` are imported one after
 * another inside one `try`, as the page's boot imports them: they are app
 * code, so what one throws is reported as the page's entry's is, the rest are
 * not imported, and boot goes on to connect the BTS and render what was
 * built, as the page's boot renders a page whose entry threw. Between the
 * imports and the BTS, the frame's `load` is dispatched at the nested page
 * ([`dispatchLoad`]); what that dispatch throws is reported here — a
 * listener's throw never reaches it, being reported by the host — and boot
 * goes on.
 *
 * Each `await` and the dispatch, whose parent listeners run inside it, are
 * where the parent can let go of this card: a new `src`, a disconnection, a
 * collected frame. `dispose` has run then, and the parent may have freed the
 * nested page already, so boot stops there and answers `false`.
 */
async function run(
  frameId: number,
  url: string,
  src: string,
  initDataJson: string,
  globalPropsJson: string,
  systemInfoJson: string,
  nativeModuleTable: string,
  beforeEntry: string,
  entryParameters: string | undefined,
): Promise<boolean> {
  try {
    // Refused past eight frames deep, so a card that embeds itself stops.
    const page = framePage(frameId);
    __WebCoreWasmUsePageRoot(page);
    __WebCoreWasmInitializeMTS({
      initData: JSON.parse(initDataJson),
      globalProps: JSON.parse(globalPropsJson),
      systemInfo: JSON.parse(systemInfoJson),
      enableJSDataProcessor: false,
      nativeModuleTable,
      nativeModuleEsmsBeforeEntry: beforeEntry,
      entryParameters,
    });
    // The card's `root` may clear `lynx.__initData`; boot keeps its own copy.
    let data = lynx.__initData;
    // Before the root's body runs, so its `__Card__` is the card's URL.
    __WebCoreWasmInitEntry(url);
    // The card's own page CSS, mounted on the frame's shadow root — the
    // nested page's parent — so it styles the nested tree alone. A card
    // without one has none registered.
    const sheet = bundleStyleSheetURL(url);
    if (hasStyleSheet(sheet)) adoptStyleSheet(sheet, shadowRootOf(page));
    // The card's load: it begins with its `root`'s evaluation, and ends at
    // this realm's first flush after the render below.
    markLoadTiming('vmExecuteStart', url);
    try {
      const root = sectionURL('root', url);
      for (const specifier of [...splitRecord(beforeEntry), root]) {
        if (specifier === root && entryParameters !== undefined) {
          __WebCoreWasmRunEntry(root);
        } else await import(specifier);
        if (disposed) break;
      }
    } catch (error) {
      // Raised again as a rejection nothing handles, as the page's boot
      // raises its entry's: the checkpoint of the entry that ran this
      // reports it.
      void Promise.reject(error);
    }
    markLoadTiming('vmExecuteEnd');
    if (disposed) return false;
    // The entry has loaded, whether or not it threw.
    try {
      dispatchLoad(src);
    } catch (error) {
      _ReportError(error);
    }
    if (disposed) return false;
    data = __WebCoreWasmProcessInitData(data);
    // The card's BTS, after its `root` ran, so what the root sent before it
    // existed is flushed to it in order behind `initialize`, as on the page.
    const background = __WebCoreWasmBackgroundWorker();
    __WebCoreWasmConnectBackground(
      background,
      data,
      backgroundThreadURL(url),
      __WebCoreWasmWorkerKey(background),
    );
    // In the same job as the connect, so what the render sends reaches the
    // BTS before the `start` the connect queued.
    __WebCoreWasmRenderPage(data);
    // Queued after the jobs the lifecycle hooks already scheduled, as the
    // page's boot queues its flush.
    void Promise.resolve().then(() => __FlushElementTree()).catch(error => {
      _ReportError(error);
    });
    return true;
  } catch (error) {
    _ReportError(error);
    return false;
  }
}

/**
 * Takes the frame's new `data`, JSON text of a plain object, as the page's
 * `update_data` takes the view's with no processor name and no reset: the
 * card's `processData` with the default processor, then its `updatePage`,
 * which is the card's own code, and merges the update into the card's data
 * as that code does; then the processed data is posted to the card's BTS as
 * `updateCardData`, which is what re-renders a ReactLynx card once its first
 * screen is out. What fails is the card's and is reported here, so nothing
 * crosses back.
 */
export function updateData(json: string): void {
  try {
    __WebCoreWasmUpdateData(json, '', false);
  } catch (error) {
    _ReportError(error);
  }
}

/**
 * Takes the frame's new `global-props`, JSON text of a plain object, as the
 * page's `update_global_props` takes the view's: merged over the card's
 * current global props, its top-level keys replacing theirs, and the merged
 * object handed to the card's BTS (`updateGlobalProps`) and then to the
 * card's own `updateGlobalProps`. What it merges over is what `boot` handed
 * `__WebCoreWasmInitializeMTS`, which seeds the same host copy the page's boot
 * seeds.
 */
export function updateGlobalProps(json: string): void {
  try {
    __WebCoreWasmUpdateGlobalProps(json);
  } catch (error) {
    _ReportError(error);
  }
}

/**
 * Dispatches the frame's `load` at this realm's page root, the nested page
 * `__WebCoreWasmUsePageRoot` chose: bubbling and composed, so the realm that holds
 * the frame's handle hears it retargeted to the frame, with web-core's
 * success `detail` and `src`, the frame's `src` as written — web-core's
 * `host.url`, native's `data->src` — for its `url`.
 */
function dispatchLoad(src: string): void {
  const event = __CreateEvent(
    // Native's `Event::EventType::kCustomEvent`, which `__CreateEvent`
    // accepts and ignores.
    8,
    'load',
    { bubbles: true, composed: true },
    { statusCode: 0, statusMessage: 'success', url: src },
  );
  __DispatchEvent(__GetPageElement(), event);
}

/**
 * Dispatches the frame's `loadmetrics` at this realm's page root, as
 * [`dispatchLoad`] dispatches `load`: the host calls it once the card's
 * load has completed, with `json`, the card's `pipeline.loadBundle` entry
 * as Lynx's JSON text, which becomes the detail's `entry` object here, in
 * the realm that reads it. A card the frame let go of dispatches nothing.
 * What the dispatch throws is reported here; a listener's throw is reported
 * by the host, in the listener's realm.
 */
export function __WebCoreWasmLoadMetrics(json: string): void {
  if (disposed) return;
  try {
    const event = __CreateEvent(
      8,
      'loadmetrics',
      { bubbles: true, composed: true },
      // This engine has no embedded mode, so every card is native's
      // `standard` one.
      { url: frameSrc, mode: 'standard', entry: JSON.parse(json) as unknown },
    );
    __DispatchEvent(__GetPageElement(), event);
  } catch (error) {
    _ReportError(error);
  }
}

/** The shadow root the nested page `page` sits in: its parent. */
function shadowRootOf(page: number): number {
  const shadow = parentNode(page);
  if (shadow === null) throw new Error('the nested page is in no frame');
  return shadow;
}

/**
 * Lets go of this card: stops its exposure with `sendEvent` — every element
 * this realm registered, and those it registers from here on — which
 * answers how many `disexposure` records it queued, and lets go of every
 * card a frame of this realm loaded; once those records are posted to the
 * card's BTS ([`__WebCoreWasmAfterExposureRecords`]) and every such card has
 * posted its own, the card's BTS — `__DestroyLifetime`, then `dispose`,
 * whose app cleanup (ReactLynx's `destroyCard`, its unmount effects) runs
 * before the BTS acknowledges and this realm terminates the Worker — then
 * `done`, the parent's, which resets the frame, and then this realm itself,
 * which the host frees outside every JavaScript call.
 *
 * Returns at once. When the stop queued nothing and no frame's card waits,
 * everything up to `done` has happened by then; otherwise it happens in the
 * host's next intersection delivery entry, one main-thread entry later,
 * after the records were dispatched at the card's still-live elements. The
 * host keeps this realm while its BTS runs, so the acknowledgement is
 * delivered here; a BTS that never answers keeps it until the view ends.
 * The nested page, with what the card built under it, is the parent's to
 * free, with `resetFrame`, in `done`, and this realm ignores what its BTS
 * says from its disposal on.
 */
export function dispose(done?: () => void): void {
  disposed = true;
  let pending = 2;
  const arrive = () => {
    pending -= 1;
    if (pending > 0) return;
    void __WebCoreWasmDispose()
      .catch(error => {
        _ReportError(error);
      })
      .finally(closeRealm);
    try {
      done?.();
    } catch (error) {
      _ReportError(error);
    }
  };
  let queued = 0;
  try {
    queued = __WebCoreWasmSwitchExposure(false, true);
  } catch (error) {
    _ReportError(error);
  }
  __WebCoreWasmCloseFrames(arrive);
  if (queued > 0) __WebCoreWasmAfterExposureRecords(arrive);
  else arrive();
}
