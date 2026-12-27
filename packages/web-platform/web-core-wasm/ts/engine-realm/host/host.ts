// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `web-core-wasm-internal:host` of the main-thread script realm, the
// global of the view's hidden frame: every member
// `ts/builtins/native.d.ts` declares, for the built-ins of the
// `core` and `main-thread` layers.
//
// A member that reads or changes the tree calls the wasm `Engine`'s export of
// the same name (`src/binding/members.rs`), which runs it over the engine's
// document and throws the member's own error text. The rest are written over
// browser APIs (timers, frames, the console, URLs, the `MessagePort` to the BTS
// Worker) or answered from what the engine holds (the startup strings, the
// containers' function bodies and named style sheets). `docs/host-members.md`
// lists every member with its status.
//
// A member this delivery does not build throws an `Error` naming it; one
// whose answer is known without the feature behind it (a timing mark no
// observer reads) is inert.
//
// This realm is the one place a container is fetched for and installed
// (`requestContainer`), for the BTS too: the view answers with the
// bytes, the engine decodes them, the background half goes to the BTS, and
// only then does whoever asked hear of it. Fetches of one URL that overlap
// share one load, and a URL that was fetched once answers `true` in the same
// call, which `lynx.fetchBundle` needs to run a callback inline
// (`bundle-fetch.ts`). A failure is not remembered.
//
// The engine owns event dispatch, and wasm never calls JavaScript, so a
// dispatch is driven here (`runDispatch`): the engine plans each call into
// the realm and this loop makes it, then hands the realm's answer back. The
// engine holds no borrow across a call, so a listener's host calls, and a
// nested `dispatchEvent`, find it free.
//
// Every entry the host makes into the realm (a timer, a frame, a message from
// the BTS, a routed event) is followed by one commit; a commit that changed
// nothing sends nothing. It runs in a later task, a posted message
// (`queueTask`) and not a timer, which HTML would clamp inside a card's
// `setInterval`, and at the latest before the next frame (`queueBeforeFrame`).

import {
  createFrameDemand,
  createFutures,
  createLoads,
  createTimers,
  describe,
  type ModuleSources,
  loadModuleSync as loadFrom,
  natives,
  queueTask,
  resolveModuleUrl as resolveFrom,
  requestModule as requestFrom,
  resolveUrl as resolveAgainst,
} from '../../shared/realm-host.ts';
import type {
  AnimationKeyframe,
  BundleLoadedMessage,
  ControlAnimationMessage,
  ElementRect,
  ElementRectResultMessage,
  EventMessage,
  ExposureRecord,
  IntersectionsMessage,
  LoadedMessage,
  MethodAnswer,
  MethodAnsweredMessage,
} from '../../runtime/protocol.ts';
import { isMainThreadMethod } from '../../runtime/main-thread-methods.ts';
import { compileFunction } from '../compile.ts';
import { context, engine, entries } from './context.ts';
import { namespaces } from './namespaces.ts';

const BACKGROUND_KEY = 1;

/** The event `web-core-wasm:element` hears an element's exposure record by (`element-papi.ts`). */
const EXPOSURE_RECORD_EVENT = 'web-core-wasm:exposure';

/** Numbers per entry of `__WebCoreWasmIntersections`, the first of them the target. */
const INTERSECTION_FIELDS = 16;

function unsupported(member: string, feature: string): Error {
  return new Error(
    `web-core-wasm-internal:host.${member} is not supported by web-core-wasm in this delivery (${feature})`,
  );
}

/** Reports what a card's main-thread script threw, as web-core reports it. */
export function reportThrown(error: unknown): void {
  const { message, stack } = describe(error);
  context.post({ type: 'scriptError', message, stack, fileName: 'lepus.js' });
}

/** One flush, whose restyle finds every animation where it is by now. */
function flushNow(): void {
  engine().syncClock(performance.now());
  context.postFlush(engine().flush());
}

function commit(): void {
  context.commitScheduled = false;
  if (context.engine !== undefined) flushNow();
}

/**
 * Runs `run` once, in a later task or before the next frame is drawn,
 * whichever comes first: after a press or a key Chrome holds a queued task
 * back until that frame has been drawn.
 */
function queueBeforeFrame(run: () => void): void {
  let waits = true;
  const once = (): void => {
    if (!waits) return;
    waits = false;
    natives.cancelAnimationFrame(frame);
    run();
  };
  const frame = natives.requestAnimationFrame(once);
  queueTask(once);
}

/** Commits once after the entry and the promise jobs it queued. */
export function scheduleCommit(): void {
  if (context.commitScheduled) return;
  context.commitScheduled = true;
  queueBeforeFrame(commit);
}

/** Runs one entry into the realm, reports what it threw, and schedules the commit. */
export function enter(run: () => void): void {
  engine().syncClock(performance.now());
  try {
    run();
  } catch (error) {
    reportThrown(error);
  }
  scheduleCommit();
}

/** Makes every call of the dispatch the engine has open on top, then closes it. */
export function runDispatch(): void {
  const wasm = engine();
  try {
    for (;;) {
      const call = wasm.nextDispatchCall();
      if (call === undefined) break;
      let outcome: number | undefined;
      try {
        const answer = entries().dispatchEvent(...(call as unknown[]));
        outcome = typeof answer === 'number' ? answer : undefined;
      } catch (error) {
        reportThrown(error);
      }
      wasm.answerDispatchCall(outcome);
    }
  } finally {
    wasm.endDispatch();
  }
}

/** Opens the dispatch of one event the main thread reported, by the shape of its facts. */
function beginRouted(message: EventMessage, timestamp: number): boolean {
  const wasm = engine();
  const { name, target, bubbles, facts } = message;
  if (facts.kind === 'key') {
    return wasm.beginKeyEvent(
      name,
      target ?? undefined,
      facts.key,
      facts.code,
      facts.repeat,
      facts.altKey,
      facts.ctrlKey,
      facts.metaKey,
      facts.shiftKey,
      timestamp,
    );
  }
  if (target === null) return false;
  switch (facts.kind) {
    case 'position':
      return wasm.beginPositionEvent(
        name,
        target,
        bubbles,
        facts.x,
        facts.y,
        timestamp,
      );
    case 'pointer':
      return wasm.beginPointerEvent(
        name,
        target,
        bubbles,
        facts.x,
        facts.y,
        facts.button,
        facts.buttons,
        facts.pointerId,
        facts.pointerType,
        timestamp,
      );
    case 'wheel':
      return wasm.beginWheelEvent(
        name,
        target,
        bubbles,
        facts.x,
        facts.y,
        facts.deltaX,
        facts.deltaY,
        timestamp,
      );
    case 'touch':
      return wasm.beginTouchEvent(
        name,
        target,
        bubbles,
        facts.x,
        facts.y,
        new Float64Array(facts.points),
        timestamp,
      );
    case 'cloned':
      return wasm.beginClonedEvent(
        name,
        target,
        bubbles,
        facts.detail,
        timestamp,
      );
    case 'exposure':
      return wasm.beginExposureEvent(name, target, timestamp);
  }
}

/**
 * An event the main thread reported on a drawn node (or, for a key, outside
 * the view), with the pointer state it moves: `:hover` before the dispatch
 * and `:active` after it, in one entry and so in one flush. A release outside the view has no target and is dispatched
 * to nobody.
 */
export function dispatchRouted(message: EventMessage): void {
  const { name, target, facts, over } = message;
  enter(() => {
    if (over !== undefined) engine().followHover(over ?? undefined);
    if (beginRouted(message, timelineMilliseconds())) runDispatch();
    if (facts.kind === 'pointer') {
      engine().followPress(
        name,
        facts.pointerId,
        facts.button,
        target ?? undefined,
      );
    }
  });
}

/**
 * One batch of exposure records, each the record event of its element, in
 * one entry: the built-ins send the lists from a promise job, which runs
 * once every record is queued.
 */
export function dispatchExposureRecords(records: ExposureRecord[]): void {
  enter(() => {
    const timestamp = timelineMilliseconds();
    for (const { target, exposureID, exposureScene, appeared } of records) {
      const detail = { exposureID, exposureScene, appeared };
      if (
        engine().beginClonedEvent(
          EXPOSURE_RECORD_EVENT,
          target,
          false,
          detail,
          timestamp,
        )
      ) runDispatch();
    }
  });
}

/** Whether a listener of the document's own events runs, where a list measures its cells for its next run. */
let inDocumentEvent = false;

function dispatchEngineEvents(): void {
  context.engineEventsScheduled = false;
  enter(() => {
    inDocumentEvent = true;
    try {
      for (;;) {
        const begun = engine().beginDocumentEvent(timelineMilliseconds());
        if (begun === undefined) return;
        if (begun) runDispatch();
      }
    } finally {
      inDocumentEvent = false;
    }
  });
}

/**
 * The events the flush, the tick or a scroll just made (the components',
 * animations, transitions, contents that began or stopped being skipped), in
 * an entry of their own afterwards: a flush can run inside a listener.
 */
export function scheduleEngineEvents(): void {
  if (context.engineEventsScheduled) return;
  if (!engine().collectDocumentEvents()) return;
  context.engineEventsScheduled = true;
  queueBeforeFrame(dispatchEngineEvents);
}

const timers = createTimers((id) => {
  enter(() => {
    entries().runTimer(id);
  });
});

const futures = createFutures((id, rejected, value) => {
  enter(() => {
    entries().settleFuture(id, rejected, value);
  });
});

const loads = createLoads((message) => {
  context.post(message);
});

const sources: ModuleSources = {
  compile: compileFunction,
  namespaces,
  futures,
  loads,
  base: () => context.baseUrl,
  body: (url) => engine().mainThreadBody(url),
};

/** The main thread's answer to a load this realm asked for. */
export function loaded(message: LoadedMessage): void {
  loads.loaded(message);
}

/** The fetches still waiting for a container, by its URL. */
const fetching = new Map<string, ((error: string | undefined) => void)[]>();

/** Has the container at the absolute `url` fetched and installed (`bundleLoaded`), then calls `done` with a failure's text or `undefined`. */
function requestContainer(
  url: string,
  done: (error: string | undefined) => void,
): void {
  const joined = fetching.get(url);
  if (joined !== undefined) {
    joined.push(done);
    return;
  }
  fetching.set(url, [done]);
  context.post({ type: 'loadBundle', url });
}

/** The main thread's answer to `requestContainer`: installs the container, then answers all that wait for it. */
export function bundleLoaded({ url, answer }: BundleLoadedMessage): void {
  let failure: string | undefined;
  if ('error' in answer) {
    failure = answer.error;
  } else {
    const { bundle } = answer;
    try {
      const bodies = engine().installContainer(
        url,
        bundle.config,
        bundle.styleInfo,
        bundle.customSectionsStyleInfo,
        bundle.lepusCode,
        bundle.manifest,
        bundle.customSections,
      );
      context.fetched.add(url);
      context.toBackground({ kind: 'container', url, bodies });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  }
  const waiting = fetching.get(url) ?? [];
  fetching.delete(url);
  for (const each of waiting) each(failure);
}

/** The BTS's `fetchResource`: answered once the container is installed here and its bodies are on the port. */
export function answerBackgroundFetch(id: number, url: string): void {
  const answer = (error: string | undefined): void => {
    context.toBackground({ kind: 'fetched', id, error });
  };
  if (context.fetched.has(url)) answer(undefined);
  else requestContainer(url, answer);
}

const frameDemand = createFrameDemand((milliseconds) => {
  enter(() => {
    entries().beginFrame(milliseconds);
  });
});

/** A message, an error or the end of the BTS, delivered to its `Worker`. */
export function deliverBackground(
  kind: string,
  data: unknown,
  filename = '',
  lineno = 0,
  colno = 0,
): void {
  enter(() => {
    entries().deliverWorkerEvent(
      BACKGROUND_KEY,
      kind,
      data,
      filename,
      lineno,
      colno,
    );
  });
}

function bytes(buffer: ArrayBuffer): Uint8Array {
  return new Uint8Array(buffer);
}

function buffer(view: Uint8Array): ArrayBuffer {
  return view.buffer as ArrayBuffer;
}

function takeOnce<K extends keyof typeof context.startup>(
  key: K,
): string | undefined {
  const value = context.startup[key];
  context.startup[key] = undefined;
  return value;
}

export function initialProcessor(): string | undefined {
  return takeOnce('initialProcessor');
}

export function requestScriptFrame(pending: boolean): void {
  frameDemand(pending);
}

export function hasStyleSheet(url: string): boolean {
  return engine().hasStyleSheet(resolveAgainst(url, context.baseUrl));
}

export function preloadStyleSheet(_url: string): void {}

export function adoptStyleSheet(url: string, shadowRoot?: number): void {
  if (shadowRoot !== undefined) {
    throw unsupported('adoptStyleSheet', 'a frame\'s shadow root');
  }
  engine().adoptStyleSheet(resolveAgainst(url, context.baseUrl));
}

export function reportScriptError(level: string, message: string): void {
  if (level === 'warn') {
    natives.console.warn(message);
    return;
  }
  context.post({
    type: 'scriptError',
    message,
    stack: undefined,
    fileName: 'lepus.js',
  });
}

export function logScriptMessage(level: string, message: string): void {
  const method = (natives.console as unknown as Record<string, unknown>)[level];
  if (typeof method === 'function') {
    Reflect.apply(method, natives.console, [message]);
  } else natives.console.log(message);
}

export function createWorker(
  url: string,
  _name: string,
  _baseUrl: string,
  background: boolean,
): number | null {
  if (!background || url !== 'web-core-wasm:bts') {
    throw unsupported(
      'createWorker',
      'a Worker a card constructs; only the card\'s background thread runs',
    );
  }
  if (context.backgroundStarted) {
    throw new Error(
      'web-core-wasm-internal:host.createWorker: the card\'s background thread already runs',
    );
  }
  context.backgroundStarted = true;
  return BACKGROUND_KEY;
}

export function sendWorkerMessage(key: number, data: unknown): void {
  if (key !== BACKGROUND_KEY) return;
  context.toBackground({ kind: 'message', data });
}

export function terminateWorker(key: number): void {
  if (key !== BACKGROUND_KEY) return;
  context.toBackground({ kind: 'terminate' });
  context.post({ type: 'terminateBackground' });
}

export function createDocument(
  defaultDisplayLinear: boolean,
  defaultOverflowVisible: boolean,
  enableCssSelector: boolean,
  enableJSDataProcessor: boolean,
  enableCssInheritance: boolean,
): number {
  const switches = [
    defaultDisplayLinear,
    defaultOverflowVisible,
    enableCssSelector,
    enableJSDataProcessor,
    enableCssInheritance,
  ];
  const index = switches.findIndex((value) => typeof value !== 'boolean');
  if (index !== -1) {
    throw new Error(
      `web-core-wasm-internal:host.createDocument expects a boolean for argument ${
        String(index)
      }`,
    );
  }
  return engine().createDocument(
    defaultDisplayLinear,
    defaultOverflowVisible,
    enableCssSelector,
    enableJSDataProcessor,
    enableCssInheritance,
  );
}

export function createPage(): number {
  return engine().createPage();
}

export function createElement(tag: string): number {
  return engine().createElement(tag);
}

export function createRawText(text: string): number {
  return engine().createRawText(text);
}

export function setAttribute(
  nodeId: number,
  name: string,
  value: string,
): void {
  engine().setAttribute(nodeId, name, value);
}

export function setCssIds(idsBuffer: ArrayBuffer, cssId: number): void {
  engine().setCssIds(bytes(idsBuffer), cssId);
}

export function setInlineStyles(
  nodeId: number,
  ...declarations: string[]
): void {
  engine().setInlineStyles(nodeId, declarations);
}

export function queryElementIds(
  root: number,
  selector: string,
  firstOnly: 0 | 1,
  includeRoot: 0 | 1,
): ArrayBuffer {
  return buffer(
    engine().queryElementIds(root, selector, firstOnly, includeRoot),
  );
}

export function supportsStyleProperty(name: string): boolean {
  return engine().supportsStyleProperty(name);
}

export function setInlineStyleProperty(
  nodeId: number,
  name: string,
  value: string,
): void {
  engine().setInlineStyleProperty(nodeId, name, value);
}

export function removeAttribute(nodeId: number, name: string): void {
  engine().removeAttribute(nodeId, name);
}

export function getAttribute(nodeId: number, name: string): string | null {
  return engine().getAttribute(nodeId, name) ?? null;
}

export function tagName(nodeId: number): string {
  return engine().tagName(nodeId);
}

export function attributeNames(nodeId: number): string {
  return engine().attributeNames(nodeId);
}

/** web-core's `ErrorCode.SUCCESS` and `ErrorCode.NODE_NOT_FOUND`. */
const SUCCESS = 0;
const NODE_NOT_FOUND = 2;

/** What the main thread has not answered yet, by the number it was asked under. */
const rectCalls = new Map<number, (rect: ElementRect) => void>();
const methodCalls = new Map<number, (answer: MethodAnswer) => void>();
let nextCall = 1;

/**
 * A UI method is the engine's, answered in the same call, except those of an
 * element the main thread runs (a web view, a sound) and
 * `boundingClientRect`: the main thread reads it from the element it draws, so
 * what the realm changed before the call is flushed first. A node in the
 * document that is not drawn has web-core's empty rectangle, relative to the
 * view, whose origin only the main thread knows.
 *
 * Inside a listener of the document's own events the rectangle is the
 * engine's of the last layout, answered at once: the list builds its cells
 * there and reads a built one's size in the same call.
 */
export function callElementMethod(
  nodeId: number,
  method: string,
  params: string,
): string | number | Promise<MethodAnswer> {
  const runsThere = isMainThreadMethod(engine().elementKind(nodeId), method);
  if (method !== 'boundingClientRect' && !runsThere) {
    return engine().invokeElementMethod(nodeId, method, params) as
      | string
      | number;
  }
  if (inDocumentEvent && !runsThere) return engine().laidOutRect(nodeId);
  flushNow();
  const elementId = engine().connectedElementId(nodeId);
  if (elementId === undefined) {
    return Promise.resolve({ code: NODE_NOT_FOUND, data: undefined });
  }
  const target = engine().wireId(nodeId) ?? null;
  const id = nextCall;
  nextCall += 1;
  return new Promise((resolve) => {
    if (runsThere) {
      methodCalls.set(id, resolve);
      context.post({ type: 'callMethod', id, target, method, params });
      return;
    }
    rectCalls.set(id, (rect) => {
      resolve({ code: SUCCESS, data: rect });
    });
    context.post({ type: 'elementRect', id, target, elementId });
  });
}

/** The main thread's answer to `boundingClientRect`, an entry of its own: the card's callback runs in the promise jobs after it. */
export function elementRectAnswered(
  { id, rect }: ElementRectResultMessage,
): void {
  const resolve = rectCalls.get(id);
  rectCalls.delete(id);
  if (resolve !== undefined) {
    enter(() => {
      resolve(rect);
    });
  }
}

/** The main thread's answer to a UI method it ran, an entry of its own as above. */
export function methodAnswered({ id, answer }: MethodAnsweredMessage): void {
  const resolve = methodCalls.get(id);
  methodCalls.delete(id);
  if (resolve !== undefined) {
    enter(() => {
      resolve(answer);
    });
  }
}

/** The timing `finishAnimation` answers from, of every animation the realm holds, by the id it was given. */
const animations = new Map<number, { duration: number; iterations: number }>();
let nextAnimation = 1;

/** The contract's flat keyframe list (offset, easing, pair count, pairs) as the Web Animations API takes it. */
function keyframeObjects(
  flat: (number | string | null)[],
): AnimationKeyframe[] {
  const keyframes: AnimationKeyframe[] = [];
  for (let at = 0; at < flat.length;) {
    const [offset, easing, pairs] = flat.slice(at, at + 3);
    at += 3;
    const keyframe: AnimationKeyframe = {};
    if (offset !== null && offset !== undefined) keyframe['offset'] = offset;
    if (easing !== null && easing !== undefined) keyframe['easing'] = easing;
    for (const end = at + Number(pairs) * 2; at < end; at += 2) {
      keyframe[String(flat[at])] = String(flat[at + 1]);
    }
    keyframes.push(keyframe);
  }
  return keyframes;
}

/**
 * The browser animates the element the main thread draws. The engine checks
 * the call first, so a refusal is answered here with the engine's text,
 * and what the realm changed before the call is flushed, so the element
 * exists. A node that is drawn nowhere gets an id that names nothing there.
 */
export function animateElement(
  nodeId: number,
  duration: number,
  delay: number,
  iterations: number,
  direction: string,
  fill: string,
  easing: string,
  ...keyframes: (number | string | null)[]
): number | string {
  const refusal = engine().checkAnimation([
    nodeId,
    duration,
    delay,
    iterations,
    direction,
    fill,
    easing,
    ...keyframes,
  ]);
  if (refusal !== undefined) return refusal;
  flushNow();
  const target = engine().wireId(nodeId);
  const id = nextAnimation;
  nextAnimation += 1;
  animations.set(id, { duration, iterations });
  if (target !== undefined) {
    const timing = { duration, delay, iterations, direction, fill, easing };
    context.post({
      type: 'animate',
      id,
      target,
      keyframes: keyframeObjects(keyframes),
      timing,
    });
  }
  return id;
}

function controlAnimation(
  id: number,
  operation: ControlAnimationMessage['operation'],
): void {
  if (!animations.has(id)) return;
  if (operation === 'cancel' || operation === 'release') animations.delete(id);
  context.post({ type: 'controlAnimation', id, operation });
}

export function playAnimation(id: number): void {
  controlAnimation(id, 'play');
}

export function pauseAnimation(id: number): void {
  controlAnimation(id, 'pause');
}

export function cancelAnimation(id: number): void {
  controlAnimation(id, 'cancel');
}

export function finishAnimation(id: number): string | undefined {
  const timing = animations.get(id);
  if (timing === undefined) return undefined;
  const refusal = context.checkFinish(timing.duration, timing.iterations);
  if (refusal === undefined) controlAnimation(id, 'finish');
  return refusal;
}

export function releaseAnimation(id: number): void {
  controlAnimation(id, 'release');
}

export function getComputedStyleMap(
  nodeId: number,
  properties: string,
  resolved: 0 | 1,
): string {
  return engine().getComputedStyleMap(nodeId, properties, resolved);
}

export function childElementIds(nodeId: number): ArrayBuffer {
  return buffer(engine().childElementIds(nodeId));
}

export function parentNode(nodeId: number): number | null {
  return engine().parentNode(nodeId) ?? null;
}

export function childIndex(nodeId: number): number {
  return engine().childIndex(nodeId);
}

export function scrollRelevanceSpan(
  scrollerId: number,
  childId: number,
): string {
  return engine().scrollRelevanceSpan(scrollerId, childId);
}

export function insertBefore(
  parent: number,
  child: number,
  reference: number | null,
): void {
  engine().insertBefore(parent, child, reference ?? undefined);
}

export function removeElement(child: number): void {
  engine().removeElement(child);
}

export function replaceElement(newElement: number, oldElement: number): void {
  engine().replaceElement(newElement, oldElement);
}

export function replaceElements(
  parent: number,
  newIds: ArrayBuffer,
  oldIds: ArrayBuffer,
): number | null {
  return engine().replaceElements(parent, bytes(newIds), bytes(oldIds)) ?? null;
}

export function swapElement(childA: number, childB: number): void {
  engine().swapElement(childA, childB);
}

export function createPlaceholders(
  list: number,
  positions: ArrayBuffer,
  ...itemKeys: (string | null | undefined)[]
): ArrayBuffer {
  if (positions.byteLength % 8 !== 0) {
    throw new Error(
      'web-core-wasm-internal:host.createPlaceholders expects an ArrayBuffer of 8-byte positions',
    );
  }
  return buffer(
    engine().createPlaceholders(list, new Float64Array(positions), itemKeys),
  );
}

export function releaseElement(nodeId: number): void {
  engine().releaseElement(nodeId);
}

export function dropElement(nodeId: number, placeholders?: ArrayBuffer): void {
  engine().dropElement(
    nodeId,
    placeholders === undefined ? undefined : bytes(placeholders),
  );
}

export function flushElementTree(
  _pipelineId: number,
  _timingFlag: string,
): void {
  flushNow();
}

let pipelines = 0;

export function generatePipelineId(): number {
  pipelines += 1;
  return pipelines;
}

export function onPipelineStart(
  _id: number,
  _origin: string,
  _dsl: string,
  _stage: string,
  _needTimestamps: 0 | 1,
): void {}

export function markPipelineTiming(_id: number, _key: string): void {}

export function bindPipelineTimingFlag(_id: number, _flag: string): void {}

export function markLoadTiming(
  _key: string,
  _url?: string,
): boolean | undefined {
  return false;
}

export function openNativePipeline(_origin: string, _flag: string): void {}

export function connectBackground(_key: number): void {}

export function observePerformance(
  _on: 0 | 1,
  _paint: 0 | 1,
  _resource: 0 | 1,
): void {
  throw unsupported('observePerformance', 'a worker realm\'s member');
}

export function takePerformanceEntries(): string {
  throw unsupported('takePerformanceEntries', 'a worker realm\'s member');
}

export function framePage(_frame: number): number {
  throw unsupported('framePage', '<frame>');
}

export function resetFrame(_frame: number): void {
  throw unsupported('resetFrame', '<frame>');
}

export function closeRealm(): void {
  throw new Error('the page realm cannot close itself');
}

export function listenerOpened(
  nodeId: number,
  eventName: string,
  kinds: number,
): void {
  engine().listenerOpened(nodeId, eventName, kinds);
}

export function listenerClosed(nodeId: number, eventName: string): void {
  engine().listenerClosed(nodeId, eventName);
}

export function listenerErrorStop(immediate: boolean): void {
  engine().listenerErrorStop(immediate);
}

export function timelineMilliseconds(): number {
  return performance.now() - context.timeOrigin;
}

export function dispatchEvent(
  nodeId: number,
  eventName: string,
  bubbles: boolean,
  composed: boolean,
  timestamp: number,
  _detail: unknown,
): undefined {
  if (
    engine().beginSyntheticEvent(
      nodeId,
      eventName,
      bubbles,
      composed,
      timestamp,
    )
  ) runDispatch();
  return undefined;
}

/**
 * The main thread observes exposure and keeps one switch for the view, as
 * web-core does. This realm registered every element of the view, so `ids`
 * adds nothing, and the stop the built-ins send for an element registered
 * while stopped changes nothing there.
 */
export function switchExposure(
  on: 0 | 1,
  sendEvent: 0 | 1,
  _ids: ArrayBuffer,
): number {
  context.post({
    type: 'switchExposure',
    on: on === 1,
    sendEvent: sendEvent === 1,
  });
  return 0;
}

/**
 * The realm's intersection observers, by number: the node of each target,
 * under the node id the UI ops name it with. The main thread observes
 * them (`ts/runtime/intersection-observers.ts`).
 */
const intersections = new Map<number, Map<number, number>>();
let nextIntersection = 1;

function intersectionTargets(
  member: string,
  observer: number,
): Map<number, number> {
  const targets = intersections.get(observer);
  if (targets === undefined) {
    throw new Error(
      `web-core-wasm-internal:host.${member}: ${
        String(observer)
      } names no intersection observer`,
    );
  }
  return targets;
}

/** The contract's margins, a length and a unit for each side, as CSS lengths. */
function marginLengths(margins: ArrayBuffer): string[] {
  const fields = margins.byteLength === 64
    ? [...new Float64Array(margins)]
    : [];
  const sides = [0, 2, 4, 6].map((at): string | undefined => {
    const [length, unit] = [fields[at], fields[at + 1]];
    return Number.isFinite(length) && (unit === 0 || unit === 1)
      ? `${String(length)}${unit === 0 ? 'px' : '%'}`
      : undefined;
  });
  if (sides.includes(undefined)) {
    throw new Error(
      'web-core-wasm-internal:host.createIntersectionObserver expects its margins as an ArrayBuffer of 8 numbers, a length and a unit for each of top, right, bottom and left',
    );
  }
  return sides as string[];
}

export function createIntersectionObserver(
  root: number,
  margins: ArrayBuffer,
  thresholds: ArrayBuffer,
): number {
  const ratios = thresholds.byteLength % 8 === 0
    ? [...new Float64Array(thresholds)]
    : [Number.NaN];
  if (!ratios.every((ratio) => ratio >= 0 && ratio <= 1)) {
    throw new Error(
      'web-core-wasm-internal:host.createIntersectionObserver expects its thresholds as an ArrayBuffer of numbers from 0 to 1',
    );
  }
  const message = {
    root: root === -1
      ? null
      : engine().numberElement('createIntersectionObserver', root),
    margins: marginLengths(margins),
    thresholds: ratios,
  };
  const observer = nextIntersection;
  nextIntersection += 1;
  intersections.set(observer, new Map());
  context.post({ type: 'createIntersectionObserver', observer, ...message });
  return observer;
}

export function observeIntersection(observer: number, nodeId: number): void {
  const targets = intersectionTargets('observeIntersection', observer);
  const target = engine().numberElement('observeIntersection', nodeId);
  targets.set(target, nodeId);
  context.post({ type: 'observeIntersection', observer, target });
}

export function dropIntersectionObserver(observer: number): void {
  intersectionTargets('dropIntersectionObserver', observer);
  intersections.delete(observer);
  context.post({ type: 'dropIntersectionObserver', observer });
}

/** What the browser reported of one observer, unless it was dropped meanwhile. */
export function deliverIntersections(
  { observer, entries: reported }: IntersectionsMessage,
): void {
  const targets = intersections.get(observer);
  if (targets === undefined) return;
  const fields = reported.map((
    field,
    at,
  ) => (at % INTERSECTION_FIELDS === 0 ? targets.get(field)! : field));
  enter(() => {
    entries().intersections(observer, fields.buffer as ArrayBuffer);
  });
}

export function setTimer(delayMilliseconds: number, repeats: boolean): number {
  return timers.setTimer(delayMilliseconds, repeats);
}

export function clearTimer(id: number): void {
  timers.clearTimer(id);
}

export function initData(): string | undefined {
  return takeOnce('initData');
}

export function globalProps(): string | undefined {
  return takeOnce('globalProps');
}

/** No module: the BTS Worker makes its `NativeModules` itself (`ts/background/modules.ts`). */
export function nativeModuleTable(): string | undefined {
  return undefined;
}

export function nativeModuleEsmsBeforeEntry(): string | undefined {
  return undefined;
}

export function fetchResource(
  url: string,
  _lazyBundle?: boolean,
): number | true {
  if (!URL.canParse(url, context.baseUrl)) {
    return futures.settled({
      error: `\`${url}\` does not resolve against \`${context.baseUrl}\``,
    });
  }
  const resolved = resolveAgainst(url, context.baseUrl);
  if (context.fetched.has(resolved)) return true;
  const id = futures.pending();
  requestContainer(resolved, (error) => {
    futures.settle(id, error === undefined ? { value: undefined } : { error });
  });
  return id;
}

export function resolveUrl(url: string): string {
  return resolveAgainst(url, context.baseUrl);
}

export function resolveModuleUrl(base: string, specifier: string): string {
  return resolveFrom(base, specifier, namespaces);
}

/**
 * What main-thread code reads as `undefined`, as in web-core
 * (`decode.worker.ts:27-28`): parameters no caller passes a value for, so
 * the realm's own globals of these names stay as they are.
 */
const UNDEFINED_NAMES = 'navigator, postMessage, window';

export function loadModuleSync(
  url: string,
  parameters: string,
): LoadedModuleSource {
  return loadFrom(url, `${parameters}, ${UNDEFINED_NAMES}`, sources);
}

export function requestModule(url: string): number {
  return requestFrom(url, sources);
}

export function waitFuture(id: number, timeoutMs: number): boolean {
  return futures.waitFuture(id, timeoutMs);
}

export function takeFuture(id: number): unknown {
  return futures.takeFuture(id);
}

export function settleFuture(id: number): void {
  futures.settleFuture(id);
}

export function canvasDetach(_target: number): number {
  throw unsupported('canvasDetach', 'canvas');
}

export function canvasTransferControl(_nodeId: number): ArrayBuffer | string {
  throw unsupported('canvasTransferControl', 'canvas');
}
