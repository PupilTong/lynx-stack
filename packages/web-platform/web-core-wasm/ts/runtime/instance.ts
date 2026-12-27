// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The main-thread half of one rendered card: the `LynxViewInstance` the
// `<lynx-view>` element creates through `ts/client/instance.ts`.
//
// It owns the card's engine (the main-thread script, the document, layout),
// which runs in a hidden frame of the shadow root (`engine-realm.ts`), its
// place in a BTS Worker (the card's app code, `background-worker.ts`), and the
// applier that draws the engine's flushes into the element's shadow root. The
// engine is on this thread, and the two exchange only the messages of
// `protocol.ts`, so neither runs inside the other (`microtask-delivery.ts`).
//
// Every resource a card's scripts load is fetched here, through the
// element's `fetch` event or with `fetch`. The bundle is requested while the
// engine's realm is made and its bytes go with `start`, so every synchronous
// load a realm makes later is answered from memory.
//
// A card script's error is web-core's `error` event and the card goes on; an
// error of the engine or the applier is the same event and ends the card,
// since later flushes assume a tree that may not exist.
//
// Sizing differs from web-core's, which lays the page out in the browser and
// shows the host after the first flush. Here the engine needs the viewport
// first, so the host is shown at once and its content box is what the engine
// lays out in. The box is read without transforms (the `ResizeObserver`
// entry, or the computed size), never from `getBoundingClientRect`, which a
// transformed ancestor scales. An `auto` height comes from the page: the
// host takes the page root's height from the flush, and that height never
// goes back to the engine, so the host growing to the page does not lay the
// page out again; with `transformVH` the host has size containment and its
// own height is sent (`docs/lynx-view-compat.md`).
//
// Input: the engine owns event dispatch, so this side only reports the
// engine node a DOM event was at, whether it bubbles and its facts, through
// one capturing, passive listener per DOM name, attached while some node
// listens for its Lynx name. Positions are relative to the host's border
// box, read at the event, as web-core's `lynxViewClientLeft`/`Top`. The scroll
// containers are the applier's (`ts/scroll/`), whose reports go on to the
// engine.
//
// The components are the engine's. What stays here is what only the browser
// has: it scrolls, loads the pictures (`picture-loader.ts`), runs web views and
// sounds (`media-elements.ts`) and the animations a card starts
// (`element-animations.ts`), observes exposure and intersections
// (`exposure-services.ts`, `intersection-observers.ts`) and answers where an
// element is on the screen (`element-rect.ts`).

import { ENGINE_ROOT_ATTRIBUTE, engineLayoutSheet } from '../engine-layout.ts';
import { UiOpApplier, type UiOpFlushInfo } from '../applier.ts';
import { lynxViewDocumentSheet } from '../client/document-style.ts';
import type { LynxViewElement } from '../client/lynx-view.ts';
import type {
  LynxViewInstance,
  LynxViewInstanceInit,
} from '../client/instance.ts';
import type {
  BrowserConfig,
  Cloneable,
  I18nResourceTranslationOptions,
  InitI18nResources,
} from '../client/types.ts';
import {
  type BackgroundCard,
  joinBackgroundWorker,
} from './background-worker.ts';
import { EngineRealm } from './engine-realm.ts';
import {
  ACTIVE_STATE,
  DOCUMENT_LEVEL_EVENTS,
  domEventName,
  HOVER_STATE,
  lynxEventName,
  RELEASE_EVENTS,
  STATE_EVENTS,
} from './events.ts';
import { eventFacts } from './cross-thread-event.ts';
import { ElementAnimations } from './element-animations.ts';
import { elementRect } from './element-rect.ts';
import {
  ExportedAnimations,
  progressTimelines,
} from './exported-animations.ts';
import { ExposureServices } from './exposure-services.ts';
import { IntersectionObservers } from './intersection-observers.ts';
import { ownFrame, reportFrameHeight } from './frame-height.ts';
import { takeEngineRules } from './injected-style.ts';
import { MediaElements } from './media-elements.ts';
import { PictureLoader } from './picture-loader.ts';
import { TextFields } from './text-fields.ts';
import { SelectionSync } from './selection-sync.ts';
import { borderSnapRatio } from './snap-ratio.ts';
import { Kind } from '../ops.ts';
import {
  cardFont,
  engineFonts,
  fallbackFonts,
  missingFontMessage,
} from './fonts.ts';
import { dispatchLynxFetchEvent } from '../client/fetch-event.ts';
import type {
  BackgroundToMain,
  ElementRectMessage,
  EngineToMain,
  FallbackAnsweredMessage,
  FallbackRequestMessage,
  FontLoad,
  LoadedMessage,
  LoadMessage,
  MainToEngine,
  ModuleCallMessage,
  ScreenMetrics,
  ScriptErrorMessage,
  Viewport,
} from './protocol.ts';

/** How long `dispose` waits for the realms' own disposal before it ends them. */
const DISPOSE_DEADLINE_MS = 1000;

/** The screen `SystemInfo` reports, as web-core's instance measures it (`LynxViewInstance.ts:58-72`), with `browserConfig` over it. Layout reads the viewport, never this. */
function screenMetrics(config: BrowserConfig | undefined): ScreenMetrics {
  const pixelRatio = globalThis.devicePixelRatio;
  return {
    pixelRatio: config?.pixelRatio ?? pixelRatio,
    pixelWidth: config?.pixelWidth ?? screen.availWidth * pixelRatio,
    pixelHeight: config?.pixelHeight ?? screen.availHeight * pixelRatio,
  };
}

interface Fetched {
  /** The URL that answered, `url` itself for a response a page made. */
  url: string;
  bytes: ArrayBuffer;
}

/** The body of the response at `url`, through the element's `fetch` event or `fetch`. */
async function fetchBytes(host: HTMLElement, url: string): Promise<Fetched> {
  const request = new Request(url);
  const response =
    await (dispatchLynxFetchEvent(host, request) ?? fetch(request));
  if (
    !(response instanceof Response) || response.type === 'error'
    || response.type === 'opaque' || response.type === 'opaqueredirect'
  ) {
    throw new TypeError(`${url} was answered with no readable response`);
  }
  if (!response.ok) {
    throw new TypeError(
      `${url} was answered with status ${String(response.status)}`,
    );
  }
  return { url: response.url || url, bytes: await response.arrayBuffer() };
}

interface Size {
  width: number;
  height: number;
}

function contentBox(host: HTMLElement): Size {
  const style = getComputedStyle(host);
  const length = (value: string): number => Number.parseFloat(value) || 0;
  let width = length(style.width);
  let height = length(style.height);
  if (style.boxSizing === 'border-box') {
    width -= length(style.borderLeftWidth) + length(style.borderRightWidth)
      + length(style.paddingLeft) + length(style.paddingRight);
    height -= length(style.borderTopWidth) + length(style.borderBottomWidth)
      + length(style.paddingTop) + length(style.paddingBottom);
  }
  return { width: Math.max(0, width), height: Math.max(0, height) };
}

function observedContentBox(entry: ResizeObserverEntry): Size {
  const box = entry.contentBoxSize[0];
  if (box === undefined) {
    return { width: entry.contentRect.width, height: entry.contentRect.height };
  }
  return { width: box.inlineSize, height: box.blockSize };
}

let loadCount = 0;

/** A card rendered into a `<lynx-view>`'s shadow root. */
export class EngineLynxViewInstance implements LynxViewInstance {
  readonly #host: LynxViewElement;
  readonly #shadowRoot: ShadowRoot;
  readonly #engine: EngineRealm;
  readonly #background: BackgroundCard;
  /** The engine's end of its channel to the BTS, a port of this document. */
  readonly #backgroundPort: MessagePort;
  readonly #applier: UiOpApplier;
  readonly #resizeObserver: ResizeObserver;
  /** The card's `@font-face` files being loaded. */
  readonly #cardFonts = new Set<Promise<void>>();
  /** The fallback requests answered, until the engine says what is still missing. */
  readonly #fallbacks = new Map<
    number,
    { request: FallbackRequestMessage; failure: { error: unknown } | undefined }
  >();
  readonly #attributeObserver: MutationObserver;
  readonly #listening = new Map<string, number>();
  readonly #attached = new Map<string, EventTarget>();
  /** The pointers pressed in the view, while the engine follows `:active`. */
  readonly #pressed = new Set<number>();
  readonly #selectionSync: SelectionSync;
  readonly #exposure: ExposureServices;
  readonly #intersections: IntersectionObservers;
  readonly #pictures: PictureLoader;
  readonly #media: MediaElements;
  readonly #textFields: TextFields;
  readonly #transformVH: boolean;
  readonly #animations = new ElementAnimations();
  readonly #exported: ExportedAnimations;
  #root: HTMLElement | null = null;
  #reportedHeight = '';
  #viewport: Viewport;
  readonly #remeasure = (): void => {
    this.#resized(contentBox(this.#host));
  };
  /** The number of this load in the document, which a fallback request names. */
  readonly #loadNumber = (loadCount += 1);
  #loaded = false;
  #started = false;
  /** `updateData` before the card started: its data is the card's initial data, as in web-core. */
  #earlyData:
    | { initData: Cloneable; processorName: string | undefined }
    | undefined;
  /** What else the page sent before `start`, which the engine reads first. */
  readonly #beforeStart: MainToEngine[] = [];
  #stopped = false;
  #nextRequest = 1;
  readonly #requests = new Map<number, () => void>();
  #disposed: (() => void) | undefined;

  constructor(init: LynxViewInstanceInit) {
    this.#host = init.host;
    this.#shadowRoot = init.shadowRoot;
    const sheets = this.#shadowRoot.adoptedStyleSheets;
    const own = [lynxViewDocumentSheet(), engineLayoutSheet()].filter((sheet) =>
      !sheets.includes(sheet)
    );
    if (own.length !== 0) {
      this.#shadowRoot.adoptedStyleSheets = [...own, ...sheets];
    }

    this.#selectionSync = new SelectionSync(
      this.#shadowRoot,
      (host) => this.#applier.idOf(host),
      (selected) => {
        if (!this.#stopped) {
          this.#post(
            selected === undefined
              ? { type: 'selection' }
              : { type: 'selection', selected },
          );
        }
      },
    );
    this.#exposure = new ExposureServices({
      elementOf: (id) => this.#applier.elementOf(id),
      scrollerAbove: (element) => this.#applier.scrollerAbove(element),
      onAppear: (target, name) => {
        if (this.#stopped || (this.#listening.get(name) ?? 0) <= 0) return;
        this.#post({
          type: 'event',
          name,
          target,
          bubbles: false,
          facts: { kind: 'exposure' },
        });
      },
      onRecords: (records) => {
        if (!this.#stopped) this.#post({ type: 'exposureRecords', records });
      },
    });
    this.#intersections = new IntersectionObservers({
      view: this.#host,
      page: () => this.#pageRoot() ?? undefined,
      elementOf: (id) => this.#applier.elementOf(id),
      onEntries: (observer, entries) => {
        if (!this.#stopped) {
          this.#post({ type: 'intersections', observer, entries });
        }
      },
    });
    this.#pictures = new PictureLoader(this.#resolvePicture, (event) => {
      if (!this.#stopped) this.#post({ type: 'pictureEvent', ...event });
    });
    this.#media = new MediaElements((target, name, detail, bubbles) => {
      if (this.#stopped || (this.#listening.get(name) ?? 0) <= 0) return;
      this.#post({
        type: 'event',
        name,
        target,
        bubbles,
        facts: { kind: 'cloned', detail },
      });
    });
    this.#textFields = new TextFields((field, report) => {
      if (!this.#stopped) this.#post({ type: 'field', field, report });
    });
    this.#exported = new ExportedAnimations(
      (id) => this.#applier.elementOf(id),
      (element) => {
        this.#animations.raise(element);
      },
    );
    this.#applier = new UiOpApplier(this.#shadowRoot, {
      animations: this.#exported,
      fields: this.#textFields,
      onListen: (id, name, enabled) => {
        this.#listening.set(
          name,
          (this.#listening.get(name) ?? 0) + (enabled ? 1 : -1),
        );
        this.#exposure.listenerChanged(id, name, enabled);
        if (name === ACTIVE_STATE && !enabled) this.#pressed.clear();
      },
      onElement: (id, kind) => {
        const element = this.#applier.elementOf(id);
        if (kind === Kind.Frame) this.#ownFrame(id, element as LynxViewElement);
        if (kind === undefined) this.#media.remove(id);
        else this.#media.add(id, kind, element!);
        this.#textFields.elementChanged(id, element, kind);
        this.#exposure.elementChanged(id);
        this.#intersections.elementChanged(id);
      },
      onAttribute: (id, name) => {
        this.#exposure.attributeChanged(id, name);
      },
      onParameter: (id, name, value) => {
        this.#media.parameterChanged(id, name, value);
      },
      pictures: this.#pictures,
      onFlush: (info) => {
        this.#afterFlush(info);
      },
      onScroll: (reports) => {
        if (!this.#stopped) this.#post({ type: 'scroll', reports });
      },
    });

    this.#transformVH = init.transformVH;
    this.#host.style.display = 'flex';
    this.#viewport = this.#measure(contentBox(this.#host));
    this.#engine = new EngineRealm(this.#shadowRoot, (message) => {
      this.#receive(message);
    }, (name) => this.#host.mainThreadModules?.[name]);
    const channel = new MessageChannel();
    this.#backgroundPort = channel.port1;
    this.#background = joinBackgroundWorker(
      {
        engine: channel.port2,
        nativeModulesMap: init.nativeModulesMap ?? {},
        nativeModulesInitData: init.nativeModulesInitData,
        napiModulesMap: init.napiModulesMap ?? {},
      },
      init.lynxGroupId,
      init.lynxGroupScope,
      (message) => {
        this.#receiveBackground(message);
      },
      (error) => {
        this.#fail(error);
      },
    );
    const cardUrl = new URL(init.url, document.baseURI).href;
    const start = {
      type: 'start',
      url: init.url,
      cardUrl,
      baseUrl: document.baseURI,
      background: channel.port1,
      screen: screenMetrics(init.browserConfig),
      initData: init.initData,
      processorName: undefined,
      globalProps: init.globalProps,
      i18nResources: init.initI18nResources,
      viewport: this.#viewport,
      timelines: progressTimelines(),
      transformVW: init.transformVW,
      transformVH: init.transformVH,
      transformREM: init.transformREM,
      transformSP: init.transformSP,
      isProfiling: init.isProfiling,
      ssr: init.ssr,
      injectedStyle: init.injectedStyleSheet === undefined
        ? ''
        : takeEngineRules(init.injectedStyleSheet),
    } as const;
    Promise.all([
      engineFonts(),
      fetchBytes(this.#host, cardUrl),
      this.#engine.ready,
    ])
      .then(async ([fonts, { bytes: bundle }]) => {
        if (this.#stopped) return;
        await this.#engine.takeInstance();
        if (this.#stopped) return;
        for (const { alias, bytes } of fonts) {
          this.#engine.post({ type: 'font', alias, bytes });
        }
        this.#started = true;
        this.#engine.post({
          ...start,
          ...this.#earlyData,
          bundle,
          viewport: this.#viewport,
        });
        for (const waiting of this.#beforeStart.splice(0)) this.#post(waiting);
      })
      .catch((error: unknown) => {
        this.#fail(error);
      });
    this.#resizeObserver = new ResizeObserver((entries) => {
      const entry = entries.at(-1);
      if (entry !== undefined) this.#resized(observedContentBox(entry));
    });
    this.#resizeObserver.observe(this.#host);
    this.#attributeObserver = new MutationObserver(this.#remeasure);
    this.#attributeObserver.observe(this.#host, {
      attributes: true,
      attributeFilter: ['width', 'height', 'auto-height'],
    });
    globalThis.addEventListener('resize', this.#remeasure);
  }

  updateData(data: Cloneable, processorName?: string): Promise<void> {
    if (!this.#started) {
      this.#earlyData = { initData: data, processorName };
      return Promise.resolve();
    }
    return this.#request((id) => ({
      type: 'updateData',
      id,
      data,
      processorName,
    }));
  }

  updateGlobalProps(data: Cloneable): Promise<void> {
    return this.#request((id) => ({ type: 'updateGlobalProps', id, data }));
  }

  sendGlobalEvent(eventName: string, params: Cloneable[]): void {
    if (this.#stopped) return;
    this.#post({ type: 'globalEvent', name: eventName, params });
  }

  sendDevtoolEvent(type: string, data: string): void {
    if (!this.#stopped) {
      this.#background.post({ type: 'devtoolEvent', event: { type, data } });
    }
  }

  sendNativeModuleEvent(moduleName: string, data: unknown): void {
    if (this.#stopped) return;
    this.#background.post({
      type: 'nativeModuleEvent',
      event: { module: moduleName, data },
    });
  }

  updateI18nResources(
    data: InitI18nResources,
    options: I18nResourceTranslationOptions,
  ): void {
    if (!this.#stopped) {
      this.#post({ type: 'updateI18nResources', resources: data, options });
    }
  }

  dispose(): Promise<void> {
    const running = !this.#stopped;
    this.#stopped = true;
    this.#resizeObserver.disconnect();
    this.#attributeObserver.disconnect();
    globalThis.removeEventListener('resize', this.#remeasure);
    this.#detachAll();
    this.#textFields.dispose();
    this.#selectionSync.dispose();
    this.#exposure.dispose();
    this.#intersections.dispose();
    this.#animations.dispose();
    this.#exported.dispose();
    this.#pictures.dispose();
    this.#media.dispose();
    this.#applier.dispose();
    for (const resolve of this.#requests.values()) resolve();
    this.#requests.clear();
    const end = (): void => {
      this.#disposed = undefined;
      this.#engine.close();
      this.#backgroundPort.close();
      this.#background.leave();
    };
    if (!running || !this.#started) {
      end();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#disposed?.();
      }, DISPOSE_DEADLINE_MS);
      this.#disposed = () => {
        clearTimeout(timer);
        end();
        resolve();
      };
      this.#post({ type: 'dispose' });
    });
  }

  #post(message: MainToEngine): void {
    if (this.#started) this.#engine.post(message);
    else this.#beforeStart.push(message);
  }

  #request(message: (id: number) => MainToEngine): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    const id = this.#nextRequest;
    this.#nextRequest += 1;
    return new Promise((resolve) => {
      this.#requests.set(id, resolve);
      this.#post(message(id));
    });
  }

  #reportScriptError(message: ScriptErrorMessage): void {
    const error = new Error(message.message);
    if (message.stack !== undefined) error.stack = message.stack;
    this.#shadowRoot.dispatchEvent(
      new CustomEvent('error', {
        detail: {
          sourceMap: { offset: { line: 2, col: 0 } },
          error,
          release: '',
          fileName: message.fileName,
        },
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }

  #receiveBackground(message: BackgroundToMain): void {
    if (this.#stopped) return;
    switch (message.type) {
      case 'scriptError':
        this.#reportScriptError(message);
        return;
      case 'moduleCall':
        this.#callPage(message);
        return;
      case 'devtoolEvent':
        this.#host.dispatchEvent(
          new CustomEvent('devtoolMessage', {
            detail: message.event,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
        return;
      case 'load':
        this.#load(message, (answer, transfer) => {
          this.#background.post(answer, transfer);
        });
        return;
    }
  }

  #load(
    { id, url }: LoadMessage,
    reply: (message: LoadedMessage, transfer: Transferable[]) => void,
  ): void {
    fetchBytes(this.#host, url).then(
      (fetched) => {
        if (!this.#stopped) {
          reply({ type: 'loaded', id, answer: fetched }, [fetched.bytes]);
        }
      },
      (error: unknown) => {
        if (!this.#stopped) {
          reply({
            type: 'loaded',
            id,
            answer: {
              error: error instanceof Error ? error.message : String(error),
            },
          }, []);
        }
      },
    );
  }

  #ownFrame(id: number, view: LynxViewElement): void {
    ownFrame(view, (height) => {
      if (!this.#stopped && this.#applier.elementOf(id) === view) {
        this.#post({ type: 'frameHeight', frame: id, height });
      }
    });
    // A page cannot reach a frame's view to give it a callback.
    if (typeof this.#host.fallbackFonts === 'function') {
      view.fallbackFonts = (request) =>
        this.#host.fallbackFonts?.(request) ?? Promise.resolve([]);
    }
  }

  /** The page's `resolveResource`, which a picture's URL goes through as in web-core; one that throws leaves the URL. */
  readonly #resolvePicture = (source: string): string => {
    try {
      return this.#host.resolveResource?.(source) ?? source;
    } catch (error) {
      console.error(error);
      return source;
    }
  };

  #measureElement({ id, target, elementId }: ElementRectMessage): void {
    const element = target === null
      ? undefined
      : this.#applier.elementOf(target);
    this.#post({
      type: 'elementRectResult',
      id,
      rect: elementRect(element, elementId, this.#host),
    });
  }

  /** Runs the element's hook for a module of the BTS; one that throws is logged, as web-core's `Rpc` logs a handler that throws. */
  #callPage({ kind, id, name, data, module }: ModuleCallMessage): void {
    const answer = (
      failed: boolean,
      value: unknown,
      transfer?: Transferable[],
    ): void => {
      if (!this.#stopped) {
        this.#background.post(
          { type: 'moduleAnswer', id, failed, value },
          transfer,
        );
      }
    };
    const called = kind === 'native'
      ? async () => ({
        data: (await this.#host.onNativeModulesCall?.(
          name,
          data,
          module,
        )) as unknown,
        transfer: undefined,
      })
      : async () =>
        await this.#host.onNapiModulesCall?.(
          name,
          data,
          module,
          this.#host,
          this.#dispatchNapiModules,
        );
    called()
      .then((result) => {
        answer(false, result?.data, result?.transfer);
      })
      .catch((error: unknown) => {
        console.error(error);
        answer(true, undefined);
      });
  }

  readonly #dispatchNapiModules = (data: Cloneable): void => {
    if (!this.#stopped) {
      this.#background.post({ type: 'napiModuleEvent', data });
    }
  };

  #measure(box: Size): Viewport {
    const autoHeight = this.#host.getAttribute('height') === 'auto'
      || this.#host.hasAttribute('auto-height');
    return {
      width: box.width,
      height: autoHeight && !this.#transformVH
        ? globalThis.innerHeight
        : box.height,
      snapRatio: borderSnapRatio(this.#host),
      autoWidth: this.#host.getAttribute('width') === 'auto',
      autoHeight,
    };
  }

  #resized(box: Size): void {
    if (this.#stopped) return;
    const next = this.#measure(box);
    const last = this.#viewport;
    if (
      next.width === last.width
      && next.height === last.height
      && next.snapRatio === last.snapRatio
      && next.autoWidth === last.autoWidth
      && next.autoHeight === last.autoHeight
    ) {
      return;
    }
    this.#viewport = next;
    if (this.#started) this.#post({ type: 'resize', viewport: next });
  }

  #receive(message: EngineToMain): void {
    if (message.type === 'disposed') {
      this.#disposed?.();
      return;
    }
    if (this.#stopped) return;
    switch (message.type) {
      case 'flush':
        try {
          this.#applier.apply(message.buffer);
        } catch (error) {
          this.#fail(error);
        }
        return;
      case 'fontLoads':
        for (const load of message.loads) {
          const loading: Promise<void> = this.#loadFont(load).finally(() =>
            this.#cardFonts.delete(loading)
          );
          this.#cardFonts.add(loading);
        }
        return;
      case 'fallbackRequest':
        void this.#answerFallback(message);
        return;
      case 'fallbackAnswered':
        this.#fallbackAnswered(message);
        return;
      case 'error': {
        const error = new Error(message.message);
        if (message.stack !== undefined) error.stack = message.stack;
        this.#fail(error);
        return;
      }
      case 'scriptError':
        this.#reportScriptError(message);
        return;
      case 'load':
        this.#load(message, (answer) => {
          this.#engine.post(answer);
        });
        return;
      case 'animate':
      case 'controlAnimation':
        try {
          if (message.type === 'animate') {
            this.#animations.animate(
              this.#applier.elementOf(message.target),
              message,
            );
          } else this.#animations.control(message);
        } catch (error) {
          const { message: text, stack } = error as Error;
          this.#reportScriptError({
            type: 'scriptError',
            message: text,
            stack,
            fileName: 'lepus.js',
          });
        }
        return;
      case 'elementRect':
        this.#measureElement(message);
        return;
      case 'callMethod':
        this.#post({
          type: 'methodAnswered',
          id: message.id,
          answer: this.#media.call(
            message.target,
            message.method,
            message.params,
          ),
        });
        return;
      case 'updated':
        this.#requests.get(message.id)?.();
        this.#requests.delete(message.id);
        return;
      case 'terminateBackground':
        this.#background.leave();
        return;
      case 'i18nResourceMissed':
        this.#shadowRoot.dispatchEvent(
          new CustomEvent('i18nResourceMissed', {
            detail: message.options,
            bubbles: true,
            composed: true,
          }),
        );
        return;
      case 'switchExposure':
        this.#exposure.switchExposureService(message.on, message.sendEvent);
        return;
      case 'createIntersectionObserver':
        this.#intersections.create(message);
        return;
      case 'observeIntersection':
        this.#intersections.observe(message.observer, message.target);
        return;
      case 'dropIntersectionObserver':
        this.#intersections.drop(message.observer);
        return;
    }
  }

  async #loadFont(load: FontLoad): Promise<void> {
    const font = await cardFont(load.urls);
    if (this.#stopped) return;
    this.#engine.post({
      type: 'fontAnswer',
      key: load.key,
      face: font ?? null,
    });
  }

  async #answerFallback(request: FallbackRequestMessage): Promise<void> {
    const { key, scripts, characters, locale, bold } = request;
    let files: readonly Uint8Array[] = [];
    let failure: { error: unknown } | undefined;
    if (typeof this.#host.fallbackFonts === 'function') {
      try {
        const answer: unknown = await this.#host.fallbackFonts({
          scripts,
          characters,
          load: this.#loadNumber,
          locale,
          weight: bold ? 700 : 400,
        });
        if (
          !Array.isArray(answer)
          || !answer.every((font) => font instanceof Uint8Array)
        ) {
          throw new TypeError(
            'fallbackFonts must resolve with an array of Uint8Array',
          );
        }
        files = answer;
      } catch (error) {
        failure = { error };
      }
    }
    const faces = await fallbackFonts(files);
    // A face of the card that is still loading may cover the text.
    if (faces.length === 0) await Promise.allSettled(this.#cardFonts);
    if (this.#stopped) return;
    this.#fallbacks.set(key, { request, failure });
    this.#engine.post({ type: 'fallbackAnswer', key, faces });
  }

  #fallbackAnswered({ key, missing }: FallbackAnsweredMessage): void {
    const answered = this.#fallbacks.get(key);
    this.#fallbacks.delete(key);
    if (answered === undefined) return;
    const { request, failure } = answered;
    const cause = failure === undefined ? [] : [failure.error];
    if (missing.length !== 0) {
      console.error(
        missingFontMessage(missing, request.characters, request.bold),
        ...cause,
      );
    } else if (failure !== undefined) {
      console.error(
        `<lynx-view> fallbackFonts failed for ${request.scripts.join(', ')}`,
        failure.error,
      );
    }
  }

  #afterFlush(info: UiOpFlushInfo): void {
    this.#syncListeners();
    this.#exposure.afterFlush();
    this.#intersections.afterFlush();
    this.#animations.afterFlush();
    this.#reportHeight();
    if (info.firstScreen && !this.#loaded) {
      this.#loaded = true;
      this.#host.dispatchEvent(
        new CustomEvent('load', {
          detail: {
            statusCode: 0,
            statusMessage: 'success',
            url: this.#host.url ?? '',
          },
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    }
  }

  #reportHeight(): void {
    const root = this.#viewport.autoHeight ? this.#root : null;
    if (root === null || root.style.height === this.#reportedHeight) return;
    this.#reportedHeight = root.style.height;
    reportFrameHeight(this.#host, Number.parseFloat(root.style.height));
  }

  #pageRoot(): HTMLElement | null {
    for (const child of this.#shadowRoot.children) {
      if (child.hasAttribute(ENGINE_ROOT_ATTRIBUTE)) {
        return child as HTMLElement;
      }
    }
    return null;
  }

  #syncListeners(): void {
    const root = this.#pageRoot();
    if (root !== this.#root) {
      this.#detachAll();
      this.#root = root;
    }
    if (root === null) return;
    const wanted = new Set<string>();
    for (const [lynxName, count] of this.#listening) {
      if (count <= 0) continue;
      const domName = domEventName(lynxName);
      for (
        const name of domName === undefined
          ? (STATE_EVENTS.get(lynxName) ?? [])
          : [domName]
      ) wanted.add(name);
    }
    for (const [domName, on] of this.#attached) {
      if (wanted.has(domName)) continue;
      on.removeEventListener(domName, this.#report, { capture: true });
      this.#attached.delete(domName);
    }
    for (const domName of wanted) {
      if (this.#attached.has(domName)) continue;
      const on: EventTarget = DOCUMENT_LEVEL_EVENTS.has(domName)
        ? document
        : this.#shadowRoot;
      on.addEventListener(domName, this.#report, {
        capture: true,
        passive: true,
      });
      this.#attached.set(domName, on);
    }
    if (this.#hears(ACTIVE_STATE)) {
      for (const name of RELEASE_EVENTS) {
        document.addEventListener(name, this.#releasedOutside, {
          capture: true,
          passive: true,
        });
      }
    } else {
      this.#detachReleases();
    }
  }

  #detachReleases(): void {
    for (const name of RELEASE_EVENTS) {
      document.removeEventListener(name, this.#releasedOutside, {
        capture: true,
      });
    }
  }

  /** Whether some node, or the engine itself, listens for `name`. */
  #hears(name: string): boolean {
    return (this.#listening.get(name) ?? 0) > 0;
  }

  #detachAll(): void {
    for (const [name, on] of this.#attached) {
      on.removeEventListener(name, this.#report, { capture: true });
    }
    this.#attached.clear();
    this.#detachReleases();
  }

  /** The engine node `event` is at: the first node of its composed path the applier holds. */
  #targetOf(event: Event): number | null {
    for (const node of event.composedPath()) {
      if (node === this.#shadowRoot) return null;
      if (!(node instanceof Node)) continue;
      const id = this.#applier.idOf(node);
      if (id !== null) return id;
    }
    return null;
  }

  readonly #report = (event: Event): void => {
    if (this.#stopped || this.#root === null) return;
    const name = lynxEventName(event.type);
    const target = this.#targetOf(event);
    const facts = eventFacts(event, this.#host.getBoundingClientRect());
    if (facts === null) return;
    const heard = this.#hears(name)
      && (target !== null || facts.kind === 'key');
    const over = this.#overAfter(event, target);
    // The `pointerover` that follows a move within the view names the node.
    const moves = event.type === 'pointerout'
      ? over === null
      : over !== undefined;
    if (!this.#movesPress(event, target) && !moves && !heard) return;
    this.#post({
      type: 'event',
      name,
      target,
      bubbles: event.bubbles,
      facts,
      ...(over === undefined ? {} : { over }),
    });
  };

  /** The end of a press outside the view, which no listener of the shadow root hears. */
  readonly #releasedOutside = (event: PointerEvent): void => {
    if (
      this.#stopped || event.composedPath().includes(this.#shadowRoot)
      || !this.#pressed.delete(event.pointerId)
    ) return;
    const facts = eventFacts(event, this.#host.getBoundingClientRect());
    if (facts !== null) {
      this.#post({
        type: 'event',
        name: event.type,
        target: null,
        bubbles: event.bubbles,
        facts,
      });
    }
  };

  /** The node the pointer is over after `event`; `undefined` when `event` does not say, or nothing follows `:hover`. */
  #overAfter(event: Event, target: number | null): number | null | undefined {
    if (!this.#hears(HOVER_STATE)) return undefined;
    if (event.type === 'pointerover') return target;
    if (event.type !== 'pointerout') return undefined;
    const { relatedTarget } = event as PointerEvent;
    return relatedTarget instanceof Node
      ? this.#applier.idOf(relatedTarget)
      : null;
  }

  /** Whether `event` presses in the view, or ends such a press, while the engine follows `:active`. */
  #movesPress(event: Event, target: number | null): boolean {
    if (!this.#hears(ACTIVE_STATE)) return false;
    const { pointerId } = event as PointerEvent;
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      return this.#pressed.delete(pointerId);
    }
    if (event.type !== 'pointerdown' || target === null) return false;
    this.#pressed.add(pointerId);
    return true;
  }

  #fail(error: unknown): void {
    if (this.#stopped) return;
    this.#stopped = true;
    for (const resolve of this.#requests.values()) resolve();
    this.#requests.clear();
    this.#detachAll();
    this.#media.dispose();
    this.#exposure.dispose();
    this.#intersections.dispose();
    this.#resizeObserver.disconnect();
    this.#attributeObserver.disconnect();
    globalThis.removeEventListener('resize', this.#remeasure);
    this.#shadowRoot.dispatchEvent(
      new CustomEvent('error', {
        detail: {
          sourceMap: { offset: { line: 2, col: 0 } },
          error: error instanceof Error ? error : new Error(String(error)),
          release: '',
          fileName: '',
        },
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }
}
