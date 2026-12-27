// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The engine's program: one per `<lynx-view>` instance, evaluated in the realm
// of the view's hidden frame (`ts/runtime/engine-realm.ts`). It holds the
// card's main-thread script realm (`realm.ts`) and drives one `Engine`, and
// answers the view's messages (`ts/runtime/protocol.ts`) with UI-op flushes.
// The view hands it an `EnginePage` once and gets the function its messages go
// to.
//
// The engine is asked of the page at `start`. It belongs to the page's one
// WebAssembly instance (`ts/runtime/engine-instance.ts`), so the program
// imports the glue as types alone, and the page frees it when the view ends.
//
// Messages are handled strictly in arrival order: those that arrive while the
// card boots wait in a queue, and any other is handled in its own microtask.
// The boot is over in the task that began it. After an engine error the program
// reports it once and ignores the rest.
//
// `start` carries the bundle's sections and the port to the BTS Worker. The engine
// decodes them once and mounts its sheets; the background function bodies
// go to the BTS before anything else on that port, so the BTS answers its loads
// from memory. Then the realm is evaluated and boots: the card's entry runs,
// the BTS is connected and the first screen is flushed. Messages the BTS sends
// arrive on the port outside the queue, each in an entry of its own; one that
// arrives before the realm is evaluated waits for it. The view's answers to a
// load, to `boundingClientRect` and to a UI method it runs arrive outside the
// queue too, each an entry. So does `dispose`, which waits for nothing.
//
// A `scroll` message stores the offsets the browser scrolled the scroll
// containers to. The components make the scrollers' events of them, which are
// dispatched in an entry of their own. The turns of an `autoplay` swiper are
// theirs too; the program waits for the next one with a timer.
// A layout may ask for `@font-face` files: after each flush the program passes
// the requests on (`fontLoads`), and each `fontAnswer` is followed by a flush
// that sends the texts the face changed. The page's own fallback fonts are
// asked for and answered the same way (`fallbackRequest`, `fallbackAnswer`).
// What the page says of a picture (`pictureEvent`) changes the document at
// once; one flush in the next frame lays out all that came by then, and the
// card's `load` and `error` events follow it.
//
// The page's browser runs the `opacity` and `transform` animations
// (`ts/runtime/exported-animations.ts`); the engine samples the rest and makes
// every event. While something needs its sample it is ticked in each animation
// frame, else in the frame after the instant it names (`nextTick`: an end or an
// event), for which one timer waits. The engine's clock is the page's
// `performance.now()` (`page-clock.ts`), moved (`syncClock`) before each
// message, entry and flush, so that a style change finds every animation where
// it is.

import './page-clock.ts';
import './page-errors.ts';
import type { Engine } from '../engine/web_core_wasm.js';
import type {
  BackgroundToEngine,
  BundleLoadedMessage,
  ConnectEngine,
  DisposeMessage,
  ElementRectResultMessage,
  EnginePage,
  FontLoad,
  FontMessage,
  LoadedMessage,
  MainToEngine,
  MethodAnsweredMessage,
  PictureEvent,
  ScrollReport,
  StartMessage,
  Viewport,
} from '../runtime/protocol.ts';
import { describe, natives } from '../shared/realm-host.ts';
import { reportToField } from './text-field.ts';
import { context } from './host/context.ts';
import { installI18n, updateI18nResources } from './i18n.ts';
import {
  answerBackgroundFetch,
  bundleLoaded,
  deliverBackground,
  deliverIntersections,
  dispatchExposureRecords,
  dispatchRouted,
  elementRectAnswered,
  loaded,
  methodAnswered,
  scheduleEngineEvents,
} from './host/host.ts';

/** The longest wait `setTimeout` takes; a longer one would fire at once. */
const LONGEST_TIMER = 2 ** 31 - 1;

let page: EnginePage;
let engine: Engine | undefined;
let failed = false;
/** `dispose` has come: nothing that waits is handled any more. */
let ended = false;
let frameRequested = false;
let realm: typeof import('./realm.ts') | undefined;
const fonts: FontMessage[] = [];

function postFlush(bytes: Uint8Array | undefined): void {
  // The engine's flush is a copy of its own, whose buffer holds nothing else.
  if (bytes !== undefined) {
    page.post({ type: 'flush', buffer: bytes.buffer as ArrayBuffer });
  }
  requestFonts();
  scheduleEngineEvents();
  awaitTick();
  awaitAutoplay();
}

function requestFonts(): void {
  if (failed || engine === undefined) return;
  const loads: FontLoad[] = [];
  const flat = engine.takeFontLoads() as (number | string)[];
  for (let at = 0; at < flat.length; at += 2) {
    const key = flat[at] as number;
    const url = flat[at + 1] as string;
    const last = loads.at(-1);
    if (last?.key === key) last.urls.push(url);
    else loads.push({ key, urls: [url] });
  }
  if (loads.length !== 0) page.post({ type: 'fontLoads', loads });
  const asked = engine.takeFallbackRequests() as (number | string | boolean)[];
  for (let at = 0; at < asked.length; at += 5) {
    const [key, scripts, characters, locale, bold] = asked.slice(
      at,
      at + 5,
    ) as [number, string, string, string, boolean];
    page.post({
      type: 'fallbackRequest',
      key,
      scripts: scripts.split(' '),
      characters,
      locale,
      bold,
    });
  }
}

function fail(error: unknown): void {
  failed = true;
  const { message, stack } = describe(error);
  page.post({ type: 'error', message, stack });
}

function live(): Engine {
  if (engine === undefined) {
    throw new Error('the engine received a message before start');
  }
  return engine;
}

function liveRealm(): typeof import('./realm.ts') {
  if (realm === undefined) {
    throw new Error('the realm received a message before start');
  }
  return realm;
}

function viewportArguments(
  viewport: Viewport,
): [number, number, number, boolean] {
  return [
    viewport.width,
    viewport.height,
    viewport.snapRatio,
    viewport.autoHeight,
  ];
}

/** What waits for its turn, in arrival order. */
const waiting: (() => void | Promise<void>)[] = [];
let handling = false;

function handleNext(): void {
  while (!handling) {
    const run = waiting.shift();
    if (run === undefined) return;
    if (failed || ended) continue;
    try {
      const unfinished = run();
      if (unfinished === undefined) continue;
      handling = true;
      unfinished.catch(fail).then(() => {
        handling = false;
        handleNext();
      });
    } catch (error) {
      fail(error);
    }
  }
}

/** Runs `run` once everything that came before it is handled: now, unless that waits. */
function inTurn(run: () => void | Promise<void>): void {
  waiting.push(run);
  handleNext();
}

function requestFrame(): void {
  if (frameRequested || failed || engine === undefined) return;
  frameRequested = true;
  natives.requestAnimationFrame((now) => {
    inTurn(() => {
      frameRequested = false;
      postFlush(engine?.tick(now));
    });
  });
}

let tickTimer: number | undefined;

/** Asks for the engine's next tick: in the next frame, or in the frame after the instant it names. */
function awaitTick(): void {
  if (tickTimer !== undefined) natives.clearTimeout(tickTimer);
  tickTimer = undefined;
  if (failed || engine === undefined) return;
  if (engine.wantsFrame()) {
    requestFrame();
    return;
  }
  const at = engine.nextTick();
  if (at === undefined) return;
  tickTimer = natives.setTimeout(() => {
    tickTimer = undefined;
    requestFrame();
  }, Math.min(Math.ceil(at - performance.now()), LONGEST_TIMER));
}

function adoptScrolls(live: Engine, reports: ScrollReport[]): void {
  const flat = reports.flatMap((report) => [
    report.id,
    report.left,
    report.top,
    report.reachLeft,
    report.reachTop,
    report.serial,
    report.shiftLeft,
    report.shiftTop,
    report.atRest ? 1 : 0,
    report.takenOver,
  ]);
  if (live.adoptScrolls(new Float64Array(flat))) postFlush(live.flush());
  else scheduleEngineEvents();
}

let autoplay: number | undefined;

/** Waits for the next turn of an `autoplay` swiper. */
function awaitAutoplay(): void {
  if (autoplay !== undefined) natives.clearTimeout(autoplay);
  autoplay = undefined;
  const wait = failed ? undefined : engine?.nextAutoplay();
  if (wait === undefined) return;
  autoplay = natives.setTimeout(() => {
    autoplay = undefined;
    inTurn(() => {
      live().syncClock(performance.now());
      live().runAutoplays();
      postFlush(live().flush());
    });
  }, Math.ceil(wait));
}

/** Tells the document at once and flushes in the next frame, or at once in a hidden page, which has no frames. */
function answerPicture(event: PictureEvent): void {
  const engine = live();
  if (event.kind === 'loaded') {
    engine.pictureLoaded(event.source, event.width, event.height);
  } else if (event.kind === 'ready') engine.pictureReady(event.source);
  else engine.pictureFailed(event.source);
  if (document.hidden) postFlush(engine.flush());
  else requestFrame();
}

function create(viewport: Viewport): Engine {
  if (engine !== undefined) throw new Error('the engine was started twice');
  const created = page.createEngine(...viewportArguments(viewport));
  engine = created;
  context.engine = created;
  for (const font of fonts.splice(0)) {
    created.registerFont(font.alias, page.fontFile(font.bytes));
  }
  return created;
}

const fromBackground: BackgroundToEngine[] = [];

function receiveBackground(message: BackgroundToEngine): void {
  if (context.entries === undefined) {
    fromBackground.push(message);
    return;
  }
  switch (message.kind) {
    case 'message':
      deliverBackground('message', message.data);
      return;
    case 'error':
      deliverBackground(
        'error',
        message.message,
        message.filename,
        message.lineno,
        message.colno,
      );
      return;
    case 'closed':
      deliverBackground('closed', undefined);
      return;
    case 'fetch':
      answerBackgroundFetch(message.id, message.url);
      return;
  }
}

function connect(port: MessagePort): void {
  context.background = port;
  page.listen(port, (message) => {
    if (!failed) receiveBackground(message);
  });
}

async function start(message: StartMessage): Promise<void> {
  const created = create(message.viewport);
  created.setProgressTimelines(
    message.timelines.scroll,
    message.timelines.view,
  );
  created.setBaseUrl(message.baseUrl);
  const { bundle } = message;
  created.loadBundle(
    message.cardUrl,
    bundle.config,
    bundle.styleInfo,
    bundle.customSectionsStyleInfo,
    bundle.lepusCode,
    bundle.manifest,
    bundle.customSections,
  );
  if (message.injectedStyle !== '') {
    created.adoptInjectedStyle(message.injectedStyle);
  }
  context.cardUrl = message.cardUrl;
  context.fetched.add(message.cardUrl);
  context.baseUrl = message.baseUrl;
  context.startup = {
    initData: JSON.stringify(message.initData ?? {}),
    globalProps: JSON.stringify(message.globalProps ?? {}),
    initialProcessor: message.processorName ?? '',
  };
  installI18n(message.i18nResources);
  connect(message.background);
  context.toBackground({
    kind: 'sources',
    cardUrl: message.cardUrl,
    baseUrl: message.baseUrl,
    bodies: created.takeBackgroundBodies(),
  });
  const text = created.bootText(
    message.screen.pixelRatio,
    message.screen.pixelWidth,
    message.screen.pixelHeight,
  );
  const evaluated = await import('./realm.ts');
  if (ended) return;
  realm = evaluated;
  for (const queued of fromBackground.splice(0)) receiveBackground(queued);
  await realm.boot(text);
}

type Queued = Exclude<
  MainToEngine,
  | LoadedMessage
  | BundleLoadedMessage
  | ElementRectResultMessage
  | MethodAnsweredMessage
  | DisposeMessage
>;

function handle(message: Queued): void | Promise<void> {
  switch (message.type) {
    case 'font':
      if (engine !== undefined) {
        engine.registerFont(message.alias, page.fontFile(message.bytes));
      } else {
        fonts.push(message);
      }
      return;
    case 'fontAnswer':
      if (message.face === null) live().failFontLoad(message.key);
      else {live().answerFontLoad(
          message.key,
          message.face.alias,
          page.fontFile(message.face.bytes),
        );}
      postFlush(live().flush());
      return;
    case 'fallbackAnswer':
      for (const { alias, bytes } of message.faces) {
        live().addFallbackFont(message.key, alias, page.fontFile(bytes));
      }
      page.post({
        type: 'fallbackAnswered',
        key: message.key,
        missing: live().answerFallback(message.key),
      });
      postFlush(live().flush());
      return;
    case 'start':
      return start(message);
    case 'resize':
      postFlush(live().resize(...viewportArguments(message.viewport)));
      return;
    case 'frameHeight':
      postFlush(live().setFrameHeight(message.frame, message.height));
      return;
    case 'pictureEvent':
      answerPicture(message);
      return;
    case 'event':
      dispatchRouted(message);
      return;
    case 'scroll':
      adoptScrolls(live(), message.reports);
      return;
    case 'field':
      postFlush(reportToField(live(), message));
      return;
    case 'selection': {
      const { target, anchor, focus } = message.selected ?? {};
      live().adoptSelection(
        target,
        anchor?.run ?? 0,
        anchor?.offset ?? 0,
        focus?.run ?? 0,
        focus?.offset ?? 0,
      );
      scheduleEngineEvents();
      return;
    }
    case 'exposureRecords':
      dispatchExposureRecords(message.records);
      return;
    case 'intersections':
      deliverIntersections(message);
      return;
    case 'updateData':
      liveRealm().updateData(message.data, message.processorName);
      page.post({ type: 'updated', id: message.id });
      return;
    case 'updateGlobalProps':
      liveRealm().updateGlobalProps(message.data);
      page.post({ type: 'updated', id: message.id });
      return;
    case 'updateI18nResources':
      updateI18nResources(message.resources, message.options);
      return;
    case 'globalEvent':
      liveRealm().sendGlobalEvent(message.name, message.params);
      return;
  }
}

function dispose(): void {
  ended = true;
  const disposed = realm === undefined ? Promise.resolve() : realm.dispose();
  disposed.catch(fail).then(() => {
    page.post({ type: 'disposed' });
  });
}

function receive(message: MainToEngine): void {
  switch (message.type) {
    case 'loaded':
      if (!failed) loaded(message);
      return;
    case 'bundleLoaded':
      if (!failed) bundleLoaded(message);
      return;
    case 'elementRectResult':
      if (!failed) elementRectAnswered(message);
      return;
    case 'methodAnswered':
      if (!failed) methodAnswered(message);
      return;
    case 'dispose':
      dispose();
      return;
    default:
      inTurn(() => {
        engine?.syncClock(performance.now());
        return handle(message);
      });
  }
}

addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  const { message, stack } = describe(event.reason);
  page.post({ type: 'scriptError', message, stack, fileName: 'lepus.js' });
});

// What a task of this realm threw and no entry caught: an engine error.
addEventListener('error', (event) => {
  event.preventDefault();
  fail(event.error ?? event.message);
});

const connectEngine: ConnectEngine = (given) => {
  page = given;
  context.post = page.post;
  context.postFlush = postFlush;
  context.mainThreadModule = page.mainThreadModule;
  context.checkFinish = page.checkFinish;
  return receive;
};

Object.assign(globalThis, { connectEngine });
