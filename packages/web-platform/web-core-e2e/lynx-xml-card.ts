// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Lynx XML cards written inside a spec. Both runtimes compile such a card in the
// browser, so a test needs no built card.
//
// A script of the card gives a value to the test with `report(...values)`, which
// writes it on the console. Both scripts can do that in both runtimes, whether
// they run on the page's thread or in a Worker.

import type { Page } from '@playwright/test';
import type { LynxFetchEvent } from '@lynx-js/web-core/client';

import { viewTag } from './fixtures.js';

const REPORT = 'card report:';

/** Answer every `.lynxml` a view of the page asks for with `source`. */
export const serveLynxXML = (page: Page, source: string) =>
  page.addInitScript((xml) => {
    document.addEventListener('fetch', (event) => {
      const fetchEvent = event as LynxFetchEvent;
      if (fetchEvent.request.url.endsWith('.lynxml')) {
        fetchEvent.respondWith(
          new Response(xml, {
            status: 200,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          }),
        );
      }
    });
  }, source);

/** For a main-thread script: `box(name, parent)` makes a view with the id `name`. */
export const BOX = `
const box = (name, parent) => {
  const view = __CreateView(0);
  __SetID(view, name);
  __SetInlineStyles(view, 'width: 100px; height: 20px; flex-shrink: 0;');
  if (parent) __AppendElement(parent, view);
  return view;
};`;

/** A main-thread script that shows an empty page. */
export const EMPTY_PAGE = `
globalThis.renderPage = () => {
  __CreatePage('0', 0);
  __FlushElementTree();
};`;

export interface CardSource {
  /** `<style>` and `<page>` elements. */
  markup?: string;
  /** The main-thread script. */
  main?: string;
  /** The background script. */
  background?: string;
}

const script = (thread: string, source: string | undefined) =>
  source === undefined ? '' : `<script thread="${thread}">
const report = (...values) => console.log(${
    JSON.stringify(REPORT)
  } + JSON.stringify(values));
${source}
</script>`;

export const lynxXML = ({ markup = '', main, background }: CardSource) =>
  `<!doctype lynx>
<lynx engine-version="4.2">
${markup}
${script('main', main)}
${script('background', background)}
</lynx>`;

/** The values of every `report` call of the page's cards, which grows as they come. */
export const collectReports = (page: Page): unknown[][] => {
  const reports: unknown[][] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (text.startsWith(REPORT)) {
      reports.push(JSON.parse(text.slice(REPORT.length)) as unknown[]);
    }
  });
  return reports;
};

/** Show the card in the shell page, and answer what it reports. */
export const openCard = async (page: Page, card: CardSource) => {
  const reports = collectReports(page);
  await serveLynxXML(page, lynxXML(card));
  await page.goto('/?resourceName=card.lynxml', { waitUntil: 'load' });
  return reports;
};

export interface ViewOptions {
  id?: string;
  attributes?: Record<string, string>;
  /** Properties of the element, set before its `url`. */
  properties?: Record<string, unknown>;
}

/** Add a view of `url` to the page, without the shell's own properties. */
export const addView = (
  page: Page,
  { id = 'view', attributes = {}, properties = {} }: ViewOptions = {},
  url = '/resources/card.lynxml',
) =>
  page.evaluate(([tag, id, attributes, properties, url]) => {
    const view = document.createElement(tag);
    view.id = id;
    for (const [name, value] of Object.entries(attributes)) {
      view.setAttribute(name, value);
    }
    Object.assign(view, properties);
    document.body.append(view);
    view.setAttribute('url', url);
  }, [viewTag(), id, attributes, properties, url] as const);

/** Show the card in a view with these options, and answer what it reports. */
export const openCardInView = async (
  page: Page,
  card: CardSource,
  options?: ViewOptions,
) => {
  const reports = collectReports(page);
  await serveLynxXML(page, lynxXML(card));
  await page.goto('/', { waitUntil: 'load' });
  await addView(page, options);
  return reports;
};

export interface LoadFailure {
  name: string;
  message: string;
}

/**
 * Why the views of the page could not load, which grows as they fail. web-core
 * leaves the reason to the page as an unhandled rejection, and web-core-wasm
 * dispatches it as the `error` event of the view.
 */
export const collectLoadFailures = async (
  page: Page,
): Promise<LoadFailure[]> => {
  const failures: LoadFailure[] = [];
  page.on('pageerror', ({ name, message }) => failures.push({ name, message }));
  await page.exposeFunction(
    'reportLoadFailure',
    (failure: LoadFailure) => void failures.push(failure),
  );
  await page.addInitScript(() => {
    document.addEventListener('error', (event) => {
      const error = (event as unknown as CustomEvent<{ error?: Error }>).detail
        ?.error;
      if (!error) return;
      const { name, message } = error;
      (globalThis as unknown as {
        reportLoadFailure(failure: LoadFailure): void;
      }).reportLoadFailure({ name, message });
    });
  });
  return failures;
};
