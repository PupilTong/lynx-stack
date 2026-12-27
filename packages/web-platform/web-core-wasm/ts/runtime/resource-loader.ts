// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Every resource a view fetches for its card: the bundles, through web-core's
// decode worker, and the scripts a card loads by themselves, on this thread.
//
// The document has one decode worker (`ts/decode-worker/`), started by the
// first load and used by all views. It fetches a bundle, or reads the response
// a listener of the element's `fetch` event gave, and posts its sections. The
// style sections and the scripts are asked for as the bytes the bundle has,
// which the engine decodes; the page configuration comes decoded and goes on
// as JSON text. Nothing is given on before the worker's `done`, so a bundle
// that breaks in a later section gives nothing.
//
// The worker names a load by its URL alone, so one load of a URL runs at a
// time and the next waits for its end. The `fetch` event of a load that waits
// has been fired: a listener hears every view at once. Nothing is kept of a
// bundle after its load.
//
// The worker needs web-core's WebAssembly module only to turn styles into
// browser CSS, which no load here asks for, so it is never sent `init`.
//
// A script's response is read here and not through web-core's dispatch, which
// answers with a response for another thread, without the URL that answered:
// that URL names the script in a stack and says whether it is JSON.
//
// `scripts/build-programs.ts` writes this module to `dist/` with web-core's
// part in it, so that a browser loads `dist/` as it is.

import {
  dispatchFetchEvent,
  LynxFetchEvent,
  templateAcceptHeader,
  TemplateSectionLabel,
} from '@lynx-js/web-core/decode-worker/client';
import type {
  LoadTemplateMessage,
  MainMessage,
  SectionMessage,
  TransferableResponse,
} from '@lynx-js/web-core/decode-worker/client';
import type { BundleSections } from './protocol.ts';

const RAW_SECTIONS = [
  TemplateSectionLabel.StyleInfo,
  TemplateSectionLabel.CustomSectionsStyleInfo,
  TemplateSectionLabel.LepusCode,
  TemplateSectionLabel.Manifest,
] as const;

type Raw = (typeof RAW_SECTIONS)[number];

interface Load {
  sections: BundleSections;
  resolve: (sections: BundleSections) => void;
  reject: (error: Error) => void;
}

/** The loads the worker has been posted, by URL. */
const loads = new Map<string, Load>();
/** The end of the last load of a URL that has not ended. */
const ends = new Map<string, Promise<void>>();
let started: Promise<Worker> | undefined;

function hold(sections: BundleSections, message: SectionMessage<Raw>): void {
  switch (message.label) {
    case TemplateSectionLabel.Configurations:
      sections.config = JSON.stringify(message.data);
      return;
    case TemplateSectionLabel.StyleInfo:
      sections.styleInfo = message.data;
      return;
    case TemplateSectionLabel.CustomSectionsStyleInfo:
      sections.customSectionsStyleInfo = message.data;
      return;
    case TemplateSectionLabel.LepusCode:
      sections.lepusCode = message.data;
      return;
    case TemplateSectionLabel.Manifest:
      sections.manifest = message.data;
      return;
    case TemplateSectionLabel.CustomSections:
      // An object comes only of a JSON artifact, which the worker refuses here.
      sections.customSections = new Uint8Array(message.data as ArrayBuffer);
      return;
  }
}

function startWorker(): Promise<Worker> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('../decode-worker/index.js', import.meta.url),
      { type: 'module', name: 'lynx-decode' },
    );
    worker.addEventListener(
      'message',
      ({ data }: MessageEvent<MainMessage<Raw>>) => {
        if (data.type === 'ready') {
          resolve(worker);
          return;
        }
        if (data.type === 'heartbreak') {
          worker.postMessage(data);
          return;
        }
        const load = loads.get(data.url);
        if (load === undefined) return;
        if (data.type === 'section') {
          hold(load.sections, data);
          return;
        }
        loads.delete(data.url);
        if (data.type === 'done') load.resolve(load.sections);
        else load.reject(new Error(data.error));
      },
    );
    worker.addEventListener('error', (event) => {
      worker.terminate();
      started = undefined;
      const error = new Error(
        event.message || 'the decode worker failed to load',
      );
      reject(error);
      for (const load of loads.values()) load.reject(error);
      loads.clear();
    });
  });
}

/** The document's decode worker once it is ready; one that failed is started again. */
function decodeWorker(): Promise<Worker> {
  if (started === undefined) {
    const starting = startWorker();
    started = starting;
    starting.catch(() => {
      if (started === starting) started = undefined;
    });
  }
  return started;
}

/** Runs `load` when the loads of `url` before it have ended. */
function inTurn<T>(url: string, load: () => Promise<T>): Promise<T> {
  const result = (ends.get(url) ?? Promise.resolve()).then(load);
  const ended = (): void => {
    if (ends.get(url) === end) ends.delete(url);
  };
  const end = result.then(ended, ended);
  ends.set(url, end);
  return result;
}

async function loadInWorker(
  url: string,
  answered: TransferableResponse | undefined,
): Promise<BundleSections> {
  const worker = await decodeWorker();
  return new Promise((resolve, reject) => {
    const message: LoadTemplateMessage = {
      type: 'load',
      url,
      fetchUrl: url,
      transformVW: false,
      transformVH: false,
      transformREM: false,
      transformSP: false,
      rawSections: RAW_SECTIONS,
      ...(answered && { response: answered.response }),
    };
    // Throws when the body was transferred before, such as one `Response` given to two events.
    worker.postMessage(message, answered?.transfer ?? []);
    loads.set(url, { sections: {}, resolve, reject });
  });
}

/** The sections of the bundle at the absolute `url`, through the `fetch` event of `host` or the worker's `fetch`. */
export async function loadBundle(
  host: EventTarget,
  url: string,
): Promise<BundleSections> {
  const request = new Request(url, {
    headers: { Accept: templateAcceptHeader },
  });
  const [answered] = await Promise.all([
    dispatchFetchEvent(host, request),
    decodeWorker(),
  ]);
  return inTurn(url, () => loadInWorker(url, answered));
}

/** A `fetch` event that keeps the response itself. */
class ScriptFetchEvent extends LynxFetchEvent {
  response: Promise<Response> | undefined;

  override respondWith(response: Response | PromiseLike<Response>): void {
    const answer = Promise.resolve(response);
    super.respondWith(answer);
    this.response = answer;
  }
}

export interface FetchedScript {
  /** The URL that answered, the requested one for a response a page made. */
  url: string;
  bytes: ArrayBuffer;
}

/** The body of the script at the absolute `url`, through the `fetch` event of `host` or `fetch`. */
export async function fetchScript(
  host: EventTarget,
  url: string,
): Promise<FetchedScript> {
  const request = new Request(url);
  const event = new ScriptFetchEvent('fetch', {
    request,
    bubbles: true,
    composed: true,
  });
  host.dispatchEvent(event);
  const response = await (event.response ?? fetch(request));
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
