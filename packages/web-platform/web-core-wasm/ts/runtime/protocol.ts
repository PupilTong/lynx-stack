// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The messages between a `<lynx-view>`'s instance, its engine and its
// background-thread (BTS) Worker, defined once and imported as types by all
// three.
//
// Three channels. The instance and the engine are on the page's thread and
// exchange the message objects themselves, each delivered in a microtask
// (`MainToEngine`, `EngineToMain`; `microtask-delivery.ts`). The instance and
// the card in its BTS Worker post to each other (`MainToBackground`,
// `BackgroundToMain`), and so do the two script realms, over a
// `MessageChannel` the instance creates and hands one port of to each
// (`EngineToBackground`, `BackgroundToEngine`). A BTS Worker can hold several
// cards, so the instance's channel to its card is a `MessageChannel` too, and
// the Worker itself is posted `MainToBackgroundWorker` alone.
//
// Every message is a small tagged object. No message carries a
// `SharedArrayBuffer`. Values the card consumes (init
// data, global props) are the ones the element received: the engine's side
// decides what to read from them.
//
// What a realm loads after boot (a lazy or external bundle, a split chunk)
// is fetched by the instance, which dispatches the element's `fetch` event,
// and answered by message, on the channel of the realm that asked: a script
// with `LoadMessage` and `LoadedMessage`, a bundle, taken apart into its
// sections, with `LoadBundleMessage` and `BundleLoadedMessage`. A bundle is the
// engine's to ask for whichever realm wanted it, so the BTS asks the engine
// (`BackgroundToEngine`'s `fetch`) and hears back on the port, where the
// container's bodies arrive first.
//
// The set is shaped for the engine and the script runtimes, which add
// members and message kinds here rather than a second channel; the engine
// ignores what it has no use for until the script runtime reads it.
//
// Below, the main thread is the page's side of a view, its instance and
// applier, and the engine is the realm in the hidden frame.
//
// The module imports the engine's classes as types, for what the page gives the
// program (`EnginePage`), and nothing else: the BTS's program has no DOM, and
// the element's types (`ts/client/types.ts`) reach `HTMLElement`. So the card's
// values are typed `unknown` here, which every `Cloneable` is, and a picture's
// answers are defined here for the loader that makes them.

import type { Engine, FontFile } from '../engine/web_core_wasm.js';

/**
 * One settled fact of a picture, `web_core_engine::link::ImageEvent`'s of the same
 * name. `loaded` has the natural size in CSS pixels.
 */
export type PictureEvent =
  | { kind: 'loaded'; source: string; width: number; height: number }
  | { kind: 'ready'; source: string }
  | { kind: 'failed'; source: string };

/**
 * The area the engine lays the page out in, in CSS pixels: the host's content
 * box, except the height of an `autoHeight` host without `transformVH`, which
 * is the browser viewport's height, the basis of `vh`.
 */
export interface Viewport {
  width: number;
  height: number;
  /** Device pixels per CSS pixel, as the browser snaps border widths (`snap-ratio.ts`). */
  snapRatio: number;
  /**
   * The host is `width="auto"`. The engine does not read it: web-core's host
   * then has `width: 100%` and inline-size containment, so its width never
   * comes from the page, and `width` is already that width.
   */
  autoWidth: boolean;
  /**
   * The host is `height="auto"` or `auto-height`: the page is laid out with
   * an indefinite height, and the host takes the page root's height.
   */
  autoHeight: boolean;
}

/**
 * One face the engine lays text out in, sent before `start`: the
 * bytes the main thread registered as a `FontFace` under the same alias.
 */
export interface FontMessage {
  type: 'font';
  alias: string;
  bytes: ArrayBuffer;
}

/**
 * The answer to one entry of a `fontLoads` message: the alias the main thread
 * registered the face under and its bytes,
 * or `null` when no source of the face could be used. It is sent once the
 * document has the `FontFace`, so a flush that names the alias finds it.
 */
export interface FontAnswerMessage {
  type: 'fontAnswer';
  key: number;
  face: { alias: string; bytes: ArrayBuffer } | null;
}

/**
 * What the page's `fallbackFonts` resolved with for the request `key`: each
 * font as in `fontAnswer`, none when the page had none or has no callback. Final for what was
 * asked.
 */
export interface FallbackAnswerMessage {
  type: 'fallbackAnswer';
  key: number;
  faces: { alias: string; bytes: ArrayBuffer }[];
}

/**
 * The screen `SystemInfo` reports: the members the element's
 * `browserConfig` names, and for the rest what the main thread measured
 * once, as web-core does: `devicePixelRatio`, and the available screen size
 * in physical pixels. The engine lays out in `Viewport`, not in this.
 */
export interface ScreenMetrics {
  pixelRatio: number;
  pixelWidth: number;
  pixelHeight: number;
}

/** What an i18n resource is found by: web-core compares these three members. */
export interface I18nResourceOptions {
  locale: string;
  channel: string;
  fallback_url?: string;
}

/** One entry of the element's `initI18nResources`. */
export interface I18nResource {
  options: I18nResourceOptions;
  resource: unknown;
}

/**
 * What the engine reads of a bundle, each part absent when the bundle has no
 * such section: the page configuration as JSON text, and the other sections as
 * the bytes the bundle has (`resource-loader.ts`).
 */
export interface BundleSections {
  config?: string;
  styleInfo?: Uint8Array;
  customSectionsStyleInfo?: Uint8Array;
  lepusCode?: Uint8Array;
  manifest?: Uint8Array;
  customSections?: Uint8Array;
}

/**
 * Starts the card, after every `font` message. `background` is the engine's end
 * of the channel to the BTS Worker.
 */
export interface StartMessage {
  type: 'start';
  /** The element's `url`, as it was given. */
  url: string;
  /** `url` resolved against `baseUrl`: the card's container URL. */
  cardUrl: string;
  /**
   * The document's base URL (`document.baseURI`): what a relative URL a card
   * loads, or one in its styles, resolves against, as in web-core, whose card
   * styles are a `<style>` in the page.
   */
  baseUrl: string;
  /** The card's bundle. */
  bundle: BundleSections;
  background: MessagePort;
  screen: ScreenMetrics;
  initData: unknown;
  /** The data processor `initData` goes through, given by an `updateData` made before the card started. */
  processorName: string | undefined;
  globalProps: unknown;
  /** The element's `initI18nResources`, which the main-thread script reads in a synchronous call. */
  i18nResources: I18nResource[];
  viewport: Viewport;
  /** The progress timelines the browser has, whose animations the engine leaves to it (`exported-animations.ts`). */
  timelines: { scroll: boolean; view: boolean };
  transformVW: boolean;
  transformVH: boolean;
  transformREM: boolean;
  transformSP: boolean;
  isProfiling: boolean;
  ssr: boolean;
  /** What the engine decides of `injectStyleRules`, as style sheet text (`injected-style.ts`). */
  injectedStyle: string;
}

export interface ResizeMessage {
  type: 'resize';
  viewport: Viewport;
}

/** The page height of the nested view of `<frame>` `frame` whose own height is automatic: the frame's content height. */
export interface FrameHeightMessage {
  type: 'frameHeight';
  frame: number;
  height: number;
}

/** How the load of a picture the engine asked for goes on (`picture-loader.ts`). */
export type PictureEventMessage = { type: 'pictureEvent' } & PictureEvent;

/**
 * What the engine needs of one DOM event to build the Lynx event,
 * one shape per kind of payload (the engine's
 * `EventDetail` shapes). Coordinates are CSS pixels relative to
 * the `<lynx-view>`'s border box, as web-core's `createCrossThreadEvent`
 * makes `x` and `y`.
 *
 * - `position`: a `click`, reported as `tap`; the detail is `{x, y}`.
 * - `pointer`: a mouse or pointer event; `button`, `buttons`, `pointerId`
 *   and `pointerType` are the DOM event's.
 * - `wheel`: a wheel event's position and its delta in pixels.
 * - `touch`: the first touch's position and every touch point, flattened
 *   as `identifier, x, y, flags` (flags: 1 in `touches`, 2 in
 *   `targetTouches`, 4 in `changedTouches`).
 * - `key`: `keydown` or `keyup`, the `KeyboardEvent` members.
 * - `cloned`: `load` or `error` of the `<lynx-view>` that draws a frame, or
 *   an event of a web view or a sound. `detail` is the event's own, which becomes the Lynx event's `detail`
 *   unchanged: the engine carries it and never reads it.
 * - `exposure`: `uiappear` or `uidisappear` of the target. No value crosses:
 *   the built-ins make the detail from the target's own exposure attributes.
 */
export type EventFacts =
  | { kind: 'position'; x: number; y: number }
  | {
    kind: 'pointer';
    x: number;
    y: number;
    button: number;
    buttons: number;
    pointerId: number;
    pointerType: string;
  }
  | { kind: 'wheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: 'touch'; x: number; y: number; points: number[] }
  | {
    kind: 'key';
    key: string;
    code: string;
    repeat: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }
  | { kind: 'cloned'; detail: unknown }
  | { kind: 'exposure' };

/** A DOM event the card listens for, reported with the node the main thread found it at. */
export interface EventMessage {
  type: 'event';
  /** The Lynx event name (`tap`, `touchstart`), from `ts/runtime/events.ts`. */
  name: string;
  /**
   * The engine node id of the event target, or `null` for a `keydown` or
   * `keyup` whose target is outside the view: the engine aims it at the
   * page element, so only `global-bindEvent` listeners and the page's own
   * hear it, as web-core's empty path does. Also `null` for the `pointerup`
   * or `pointercancel` outside the view of a press that began in it, which
   * ends the card's `:active` and is dispatched to nobody.
   */
  target: number | null;
  /** The DOM event's `bubbles`: a non-bubbling event runs no bubble or global pass past its target. */
  bubbles: boolean;
  facts: EventFacts;
  /**
   * The node the pointer is over after a `pointerover` or a `pointerout`, or
   * `null` when it left the view: the card's `:hover`. Present while the
   * engine follows `:hover`.
   */
  over?: number | null;
}

/** One scroll container in the engine's coordinates, CSS px: the arguments of `Components::adopt_scroll`. */
export interface ScrollReport {
  id: number;
  left: number;
  top: number;
  reachLeft: number;
  reachTop: number;
  /** The latest request or auto-scroll handled; 0 before the first. */
  serial: number;
  shiftLeft: number;
  shiftTop: number;
  atRest: boolean;
  /** The latest request handled when the user last moved the scroller; 0 before that. */
  takenOver: number;
}

/**
 * Where the browser has the scroll containers that moved, or whose request
 * or correction was carried out: at most one message per animation frame for
 * the view (`ts/scroll/scrollers.ts`). The engine stores the offsets and the
 * components make the scrollers' events from them.
 */
export interface ScrollMessage {
  type: 'scroll';
  reports: ScrollReport[];
}

/** What the user did in a text field's control (`docs/text-field.md`), from node `field`. Offsets are UTF-16 units. */
export interface FieldMessage {
  type: 'field';
  field: number;
  report: FieldReport;
}

export type FieldReport =
  | {
    type: 'edit';
    /** The script write the value follows. */
    version: number;
    seq: number;
    value: string;
    start: number;
    end: number;
    /** Enter: in an `<input>` the value is the one before. */
    lineBreak: boolean;
    /** The value is a composition's intermediate one. */
    composing: boolean;
  }
  | { type: 'select'; version: number; seq: number; start: number; end: number }
  | { type: 'focus' }
  | { type: 'blur' };
/** A place in the drawn text of a text host: the place in document order of the run, or of the piece of a loose text, and UTF-16 units of its text. */
export interface TextPosition {
  run: number;
  offset: number;
}

/** What the user selected in one text of the page, or that nothing is; the engine makes `selectionchange` from it. */
export interface SelectionMessage {
  type: 'selection';
  /** The engine node id of the text host; `anchor` and `focus` are left out without one. */
  selected?: { target: number; anchor: TextPosition; focus: TextPosition };
}

/** One entry of an `exposure` or `disexposure` global event, as the main thread observed it. */
export interface ExposureRecord {
  /** The engine node id: the engine makes the entry's `dataset`, `target` and `unique-id` from the node. */
  target: number;
  /**
   * The `exposure-id` it was exposed under, which the attribute may no
   * longer hold; `null` for a node observed for its listener alone.
   */
  exposureID: string | null;
  exposureScene: string;
  /** True for the `exposure` list, false for the `disexposure` list. */
  appeared: boolean;
}

/**
 * The exposure records of one 50 ms batch, in the order they were made. The
 * engine hands them to the realm in one entry, whose built-ins send one
 * `exposure` list and then one `disexposure` list to the BTS.
 */
export interface ExposureRecordsMessage {
  type: 'exposureRecords';
  records: ExposureRecord[];
}

/**
 * What the browser reported of one intersection observer in one call:
 * `__WebCoreWasmIntersections`' sixteen numbers per entry, the target by its engine
 * node id.
 */
export interface IntersectionsMessage {
  type: 'intersections';
  observer: number;
  entries: Float64Array;
}

export interface UpdateDataMessage {
  type: 'updateData';
  /** Matches a later acknowledgement to the call that sent it. */
  id: number;
  data: unknown;
  processorName: string | undefined;
}

export interface UpdateGlobalPropsMessage {
  type: 'updateGlobalProps';
  id: number;
  data: unknown;
}

/** `updateI18nResources` of the element: `resources` are added, and `options` names the one the BTS hears of. */
export interface UpdateI18nResourcesMessage {
  type: 'updateI18nResources';
  resources: I18nResource[];
  options: I18nResourceOptions;
}

/** `sendGlobalEvent` of the element. */
export interface GlobalEventMessage {
  type: 'globalEvent';
  name: string;
  params: unknown[];
}

/**
 * Asks the main thread for the script at `url`, an absolute URL. `id` matches
 * the answer; each realm numbers its own.
 */
export interface LoadMessage {
  type: 'load';
  id: number;
  url: string;
}

/**
 * The answer to a `load`: the body, whose buffer is transferred to the BTS,
 * and the URL that answered (after redirects), or the failure's text.
 */
export interface LoadedMessage {
  type: 'loaded';
  id: number;
  answer: { url: string; bytes: ArrayBuffer } | { error: string };
}

/** Asks the main thread for the bundle at `url`, an absolute URL no other request is waiting for. */
export interface LoadBundleMessage {
  type: 'loadBundle';
  url: string;
}

/** The answer to the `loadBundle` of `url`: the bundle, or the failure's text. */
export interface BundleLoadedMessage {
  type: 'bundleLoaded';
  url: string;
  answer: { bundle: BundleSections } | { error: string };
}

/** The answer to `elementRect` number `id`. */
export interface ElementRectResultMessage {
  type: 'elementRectResult';
  id: number;
  rect: ElementRect;
}

/** What a UI method answers: web-core's code and the method's `data`. */
export interface MethodAnswer {
  code: number;
  data: unknown;
}

/** The answer to `callMethod` number `id`. */
export interface MethodAnsweredMessage {
  type: 'methodAnswered';
  id: number;
  answer: MethodAnswer;
}

/** The `data` of `boundingClientRect`: CSS pixels relative to the `<lynx-view>`'s border box. */
export interface ElementRect {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Stops the card: the realm runs its disposal, which waits for the BTS to
 * acknowledge its own, and answers `disposed`; the instance removes the
 * engine's frame and leaves the BTS Worker then, or after a deadline.
 */
export interface DisposeMessage {
  type: 'dispose';
}

export type MainToEngine =
  | FontMessage
  | FontAnswerMessage
  | FallbackAnswerMessage
  | StartMessage
  | ResizeMessage
  | FrameHeightMessage
  | PictureEventMessage
  | EventMessage
  | ScrollMessage
  | FieldMessage
  | SelectionMessage
  | ExposureRecordsMessage
  | IntersectionsMessage
  | UpdateDataMessage
  | UpdateGlobalPropsMessage
  | UpdateI18nResourcesMessage
  | GlobalEventMessage
  | LoadedMessage
  | BundleLoadedMessage
  | ElementRectResultMessage
  | MethodAnsweredMessage
  | DisposeMessage;

/** One UI-op flush (`docs/ui-ops.md`). */
export interface FlushMessage {
  type: 'flush';
  buffer: ArrayBuffer;
}

/** One `@font-face` face the card's text uses; its `src` URLs, absolute, in order. */
export interface FontLoad {
  key: number;
  urls: string[];
}

/** The faces the last flush's text asked for, each once per card. */
export interface FontLoadsMessage {
  type: 'fontLoads';
  loads: FontLoad[];
}

/**
 * The scripts the page's text has characters of that no face covers, at one
 * weight, or the emoji (`scripts` is then `['Zsye']`). `locale` is empty when
 * the engine was given none.
 */
export interface FallbackRequestMessage {
  type: 'fallbackRequest';
  key: number;
  scripts: string[];
  characters: string;
  locale: string;
  bold: boolean;
}

/** The reply to a `fallbackAnswer`: the scripts of the request that text still has no font for. */
export interface FallbackAnsweredMessage {
  type: 'fallbackAnswered';
  key: number;
  missing: string[];
}

/** The engine failed; the instance reports it and stops applying. */
export interface ErrorMessage {
  type: 'error';
  message: string;
  stack: string | undefined;
}

/**
 * A card script reported an error, or threw one nothing caught. The card
 * goes on; the instance reports it with web-core's `error` event, naming
 * the file web-core names (`lepus.js` for the main-thread script,
 * `app-service.js` for the BTS).
 */
export interface ScriptErrorMessage {
  type: 'scriptError';
  message: string;
  stack: string | undefined;
  fileName: string;
}

/** The realm has handled `updateData` or `updateGlobalProps` number `id`. */
export interface UpdatedMessage {
  type: 'updated';
  id: number;
}

/** The realm has run its disposal, the BTS's included. */
export interface DisposedMessage {
  type: 'disposed';
}

/** The realm terminated its BTS (`Worker.terminate`); the instance ends that Worker. */
export interface TerminateBackgroundMessage {
  type: 'terminateBackground';
}

/**
 * `lynx.stopExposure({sendEvent})` (`on` false) or `lynx.resumeExposure()`
 * (`on` true) of either script thread, for the exposure the main thread
 * observes. `sendEvent` is read when `on` is false.
 */
export interface SwitchExposureMessage {
  type: 'switchExposure';
  on: boolean;
  sendEvent: boolean;
}

/**
 * Creates the realm's intersection observer number `observer`
 * (`intersection-observers.ts`), which observes nothing yet.
 */
export interface CreateIntersectionObserverMessage {
  type: 'createIntersectionObserver';
  observer: number;
  /** The engine node id of the root, `null` for the view. */
  root: number | null;
  /** The root margin's top, right, bottom and left, as CSS lengths. */
  margins: string[];
  thresholds: number[];
}

/** Adds the node `target` to intersection observer `observer`, whether or not it is drawn. */
export interface ObserveIntersectionMessage {
  type: 'observeIntersection';
  observer: number;
  target: number;
}

export interface DropIntersectionObserverMessage {
  type: 'dropIntersectionObserver';
  observer: number;
}

/** The card looked up an i18n resource the page has not given: the `detail` of the element's `i18nResourceMissed`. */
export interface I18nResourceMissedMessage {
  type: 'i18nResourceMissed';
  options: unknown;
}

/**
 * `boundingClientRect` of a node, called in either realm: the main thread reads
 * it from the element, after the flushes sent before it, and answers
 * `elementRectResult`. A method of an element the main thread runs is
 * `callMethod`; every other UI method is the engine's.
 */
export interface ElementRectMessage {
  type: 'elementRect';
  /** Matches the answer to the call; the engine's realm numbers them. */
  id: number;
  /** The engine node id, `null` for a node no flush ever named: a node that is not drawn has an empty rectangle. */
  target: number | null;
  /** The node's `id` attribute, which goes into the answer. */
  elementId: string;
}

/** A UI method of a web view or a sound (`main-thread-methods.ts`), answered `methodAnswered`; `params` is JSON text. */
export interface CallMethodMessage {
  type: 'callMethod';
  id: number;
  /** The engine node id, `null` for a node no flush ever named. */
  target: number | null;
  method: string;
  params: string;
}

/** One keyframe of an `animate`: its offset and easing when the card gave them, and its properties by IDL attribute name. */
export type AnimationKeyframe = Record<string, string | number>;

/**
 * `Element.animate(keyframes, timing)` on a node, for the browser's Web
 * Animations API. The engine has checked the call and chosen the id.
 */
export interface AnimateMessage {
  type: 'animate';
  /** What later `controlAnimation` messages name the animation by. */
  id: number;
  /** The engine node id. */
  target: number;
  keyframes: AnimationKeyframe[];
  timing: {
    duration: number;
    delay: number;
    iterations: number;
    direction: string;
    fill: string;
    easing: string;
  };
}

/** An operation on the animation `id`. `cancel` and `release` are the last it hears; `release` leaves the animation running. */
export interface ControlAnimationMessage {
  type: 'controlAnimation';
  id: number;
  operation: 'play' | 'pause' | 'finish' | 'cancel' | 'release';
}

export type EngineToMain =
  | FlushMessage
  | FontLoadsMessage
  | FallbackRequestMessage
  | FallbackAnsweredMessage
  | ElementRectMessage
  | CallMethodMessage
  | AnimateMessage
  | ControlAnimationMessage
  | ErrorMessage
  | ScriptErrorMessage
  | UpdatedMessage
  | LoadMessage
  | LoadBundleMessage
  | DisposedMessage
  | TerminateBackgroundMessage
  | SwitchExposureMessage
  | CreateIntersectionObserverMessage
  | ObserveIntersectionMessage
  | DropIntersectionObserverMessage
  | I18nResourceMissedMessage;

/**
 * What the view gives the engine's program. All are functions of the page: a
 * browser calls no function of the program's realm once the view has left the
 * document (`engine-realm.ts`).
 */
export interface EnginePage {
  post(message: EngineToMain): void;
  /** Starts `port` and calls `deliver` with each of its messages. */
  listen(
    port: MessagePort,
    deliver: (message: BackgroundToEngine) => void,
  ): void;
  /**
   * `lynx.module(name)` of the main-thread script: the entry of the element's
   * `mainThreadModules` at the time of the call. A read whose
   * value the call returns, so it is a function and not a message.
   */
  mainThreadModule(name: string): unknown;
  /**
   * The card's engine, asked for once, at `start`. It is an object of the page's
   * realm (`engine-instance.ts`), and so are the arrays its calls return and the
   * errors they throw (`ts/engine-realm/page-errors.ts`). The page frees it.
   */
  createEngine(
    width: number,
    height: number,
    snapRatio: number,
    autoHeight: boolean,
  ): Engine;
  /** The page's instance's copy of a font's bytes, for the engine to register. */
  fontFile(bytes: ArrayBuffer): FontFile;
  /** `Engine.checkFinish`, the one function of the glue that needs no engine. */
  checkFinish(duration: number, iterations: number): string | undefined;
}

/** What the engine's program leaves on its realm's global: takes the view's side and gives the function its messages go to. */
export type ConnectEngine = (
  page: EnginePage,
) => (message: MainToEngine) => void;

/** Starts one card in a BTS Worker: the card's ports, and what the page gives its background code. */
export interface BackgroundInitMessage {
  type: 'init';
  /** The channel to the card's engine. */
  engine: MessagePort;
  /** The channel to the card's instance. */
  main: MessagePort;
  /** Whether the Worker was made for a group of views, the same for each of its cards. */
  grouped: boolean;
  /** The element's `nativeModulesMap`: a module URL by name, which the BTS Worker imports. */
  nativeModulesMap: Record<string, string>;
  /** `nativeModulesInitData`: what each module's factory is given, by name. */
  nativeModulesInitData: Record<string, unknown> | undefined;
  /** The element's `napiModulesMap`, as `nativeModulesMap`. */
  napiModulesMap: Record<string, string>;
}

/**
 * A module of the BTS calls the page: `onNativeModulesCall(name, data,
 * module)`, or `onNapiModulesCall` for a module of `napiModulesMap`, whose
 * names are a set of their own. `id` matches the answer.
 */
export interface ModuleCallMessage {
  type: 'moduleCall';
  kind: 'native' | 'napi';
  id: number;
  name: string;
  data: unknown;
  module: string;
}

/** An event of `lynx.getDevtool()`, web-core's `{type, data}`, which is the `detail` of the element's `devtoolMessage`. */
export interface DevtoolEvent {
  type: string;
  data: unknown;
}

/** To the BTS, what `sendDevtoolEvent` was given; from it, what the card dispatched. */
export interface DevtoolEventMessage {
  type: 'devtoolEvent';
  event: DevtoolEvent;
}

/** Asks for the time of the page's next animation frame, from a card in a `SharedWorker`, which has no frames. */
export interface AnimationFrameRequestMessage {
  type: 'requestAnimationFrame';
  id: number;
}

/** The answer to `requestAnimationFrame` number `id`: the frame's time since the epoch, since each side has a time origin of its own. */
export interface AnimationFrameMessage {
  type: 'animationFrame';
  id: number;
  time: number;
}

export type BackgroundToMain =
  | ScriptErrorMessage
  | ModuleCallMessage
  | DevtoolEventMessage
  | LoadMessage
  | AnimationFrameRequestMessage;

/** The hook's answer to `moduleCall` number `id`; `failed` when it threw, which the main thread has logged. */
export interface ModuleAnswerMessage {
  type: 'moduleAnswer';
  id: number;
  failed: boolean;
  value: unknown;
}

/** `sendNativeModuleEvent` of the element, for the handler that module's factory set. */
export interface NativeModuleEvent {
  module: string;
  data: unknown;
}

export interface NativeModuleEventMessage {
  type: 'nativeModuleEvent';
  event: NativeModuleEvent;
}

/** What `onNapiModulesCall`'s `dispatchNapiModules` was given, for the card's NAPI listeners. */
export interface NapiModuleEventMessage {
  type: 'napiModuleEvent';
  data: unknown;
}

/** Ends a `SharedWorker` whose last card has left: no frame can terminate one. */
export interface BackgroundCloseMessage {
  type: 'close';
}

/** What a BTS Worker itself is posted, on its global or, for a `SharedWorker`, on a frame's port. */
export type MainToBackgroundWorker =
  | BackgroundInitMessage
  | BackgroundCloseMessage;

/** Ends the card when its engine cannot: the card's cleanup runs, unless it has. */
export interface BackgroundDisposeMessage {
  type: 'dispose';
}

export type MainToBackground =
  | ModuleAnswerMessage
  | NativeModuleEventMessage
  | NapiModuleEventMessage
  | DevtoolEventMessage
  | LoadedMessage
  | AnimationFrameMessage
  | BackgroundDisposeMessage;

/**
 * What the engine sends its card in the BTS Worker. `sources` comes first, before
 * the BTS boots: every background function body of the bundle, flattened as
 * URL then text, so the BTS answers its synchronous loads from memory,
 * and the card's URL, which counts as fetched.
 *
 * `container` carries the background bodies of one more container, sent
 * once, when the engine has installed it, whichever realm asked for it: from
 * then on the BTS answers a fetch of `url` itself. `fetched` answers the
 * BTS's `fetch` number `id`, after the `container` it waited for, so a
 * script that goes on from it finds the bodies in both realms; `error` is a
 * failure's text. `i18nResource` is what the main-thread script's last look-up
 * or the page's last update found, `undefined` when that was nothing.
 * `terminate` ends the card.
 */
export type EngineToBackground =
  | { kind: 'sources'; cardUrl: string; baseUrl: string; bodies: string[] }
  | { kind: 'container'; url: string; bodies: string[] }
  | { kind: 'fetched'; id: number; error: string | undefined }
  | { kind: 'message'; data: unknown }
  | { kind: 'i18nResource'; resource: unknown }
  | { kind: 'terminate' };

/**
 * What the BTS Worker sends the engine: a
 * worker's events for its `Worker`, and `fetch`, which asks for the container
 * at the absolute URL `url`; `id` is the BTS's own future.
 */
export type BackgroundToEngine =
  | { kind: 'fetch'; id: number; url: string }
  | { kind: 'message'; data: unknown }
  | {
    kind: 'error';
    message: string;
    filename: string;
    lineno: number;
    colno: number;
  }
  | { kind: 'closed' };
