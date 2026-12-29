// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
import { expect, isWebCoreWasm, test } from '../fixtures.js';
import type { Page } from '@playwright/test';
import type { LynxFetchEvent } from '@lynx-js/web-core/client';
import {
  addView,
  BOX,
  collectLoadFailures,
  collectReports,
  lynxXML,
  serveLynxXML,
} from '../lynx-xml-card.js';

const port = process.env['PORT'] ?? 3080;
const appOrigin = `http://localhost:${port}`;
const pink = 'rgb(255, 192, 203)';

declare global {
  var fetchEventUrls: string[];
  var bodyChunksPosted: number;
}

/**
 * Answers every `fetch` event from a listener on the document, which the event
 * bubbles to. A request for the bundle `from` is answered with the bundle `to`,
 * which proves the view used the response instead of fetching by itself.
 */
const answerFetchEvents = (page: Page, from = '', to = '') =>
  page.addInitScript(({ from, to }) => {
    globalThis.fetchEventUrls = [];
    document.addEventListener('fetch', (event) => {
      const fetchEvent = event as LynxFetchEvent;
      const { url } = fetchEvent.request;
      globalThis.fetchEventUrls.push(url);
      fetchEvent.respondWith(
        from && url.includes(from)
          ? fetch(url.replace(from, to))
          : fetch(fetchEvent.request),
      );
    });
  }, { from, to });

test.describe('lynx-view fetch event', () => {
  test('renders the bundle a listener responds with', async ({ page }) => {
    await answerFetchEvents(page, 'fetch-event-alias', 'basic-pink-rect');
    // There is no such bundle: the view only renders through the listener.
    await page.goto('/?casename=fetch-event-alias', { waitUntil: 'load' });

    await expect(page.locator('#target')).toHaveCSS('background-color', pink);
    expect(await page.evaluate(() => globalThis.fetchEventUrls)).toEqual([
      `${appOrigin}/dist/fetch-event-alias.web.bundle`,
    ]);
  });

  test('streams the body through a port where streams are not transferable', async ({ page }) => {
    await page.addInitScript(() => {
      // Behave like a browser that cannot transfer a ReadableStream.
      globalThis.bodyChunksPosted = 0;
      const postMessage = MessagePort.prototype.postMessage as (
        this: MessagePort,
        message: unknown,
        options?: Transferable[] | StructuredSerializeOptions,
      ) => void;
      MessagePort.prototype.postMessage = function(
        this: MessagePort,
        message: unknown,
        options?: Transferable[] | StructuredSerializeOptions,
      ) {
        const transfer = Array.isArray(options)
          ? options
          : options?.transfer ?? [];
        if (transfer.some((item) => item instanceof ReadableStream)) {
          throw new DOMException('Not transferable', 'DataCloneError');
        }
        if ((message as { type?: unknown } | null)?.type === 'chunk') {
          globalThis.bodyChunksPosted++;
        }
        postMessage.call(this, message, options);
      };
    });
    await answerFetchEvents(page, 'fetch-event-alias', 'basic-pink-rect');
    await page.goto('/?casename=fetch-event-alias', { waitUntil: 'load' });

    await expect(page.locator('#target')).toHaveCSS('background-color', pink);
    // That the body goes through a port in chunks is how web-core reaches its
    // decode Worker; web-core-wasm reads it on the page's thread.
    if (!isWebCoreWasm(test.info())) {
      expect(await page.evaluate(() => globalThis.bodyChunksPosted))
        .toBeGreaterThan(0);
    }
  });

  test('answers the external bundles of the view', async ({ page }) => {
    await answerFetchEvents(page);
    await page.goto('/?casename=external-bundle', { waitUntil: 'load' });

    await expect(page.getByText('hello-from-external')).toHaveCount(1);
    await expect(page.locator('#target')).toHaveCSS(
      'background-color',
      'rgb(1, 2, 3)',
    );
    expect(await page.evaluate(() => globalThis.fetchEventUrls)).toEqual([
      `${appOrigin}/dist/external-bundle.web.bundle`,
      `${appOrigin}/resources/external-bundle/greeting.web.bundle`,
    ]);
  });
});

const CARD = lynxXML({
  main: `${BOX}
    globalThis.renderPage = () => {
      box('target', __CreatePage('0', 0));
      __FlushElementTree();
    };`,
});

/** The shell page without a view, whose document answers a view with `CARD`. */
const openShell = async (page: Page) => {
  const failures = await collectLoadFailures(page);
  await serveLynxXML(page, CARD);
  await page.goto('/', { waitUntil: 'load' });
  return failures;
};

const target = (page: Page, view = 'view') => page.locator(`#${view} #target`);

test.describe('respondWith()', () => {
  test('stops the other listeners, and works once', async ({ page }) => {
    await openShell(page);
    await page.evaluate((card) => {
      const seen: string[] = [];
      Object.assign(globalThis, { seen });
      document.body.addEventListener('fetch', (event) => {
        const fetchEvent = event as LynxFetchEvent;
        fetchEvent.respondWith(new Response(card));
        try {
          fetchEvent.respondWith(new Response('second'));
        } catch (error) {
          seen.push((error as DOMException).name);
        }
      });
      document.body.addEventListener('fetch', () => seen.push('same target'));
      document.documentElement.addEventListener(
        'fetch',
        () => seen.push('parent'),
      );
    }, CARD);
    await addView(page);
    await expect(target(page)).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(globalThis, 'seen')))
      .toEqual(['InvalidStateError']);
  });

  test('after the dispatch throws InvalidStateError, and the view fetches by itself', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.route('**/card.lynxml', (route) =>
      route.fulfill({
        contentType: 'text/plain; charset=utf-8',
        body: CARD,
      }));
    await page.evaluate(() => {
      const events: Event[] = [];
      Object.assign(globalThis, { events });
      document.addEventListener('fetch', (event) => events.push(event));
    });
    await addView(page);
    await expect(target(page)).toBeVisible();
    expect(
      await page.evaluate(() =>
        (Reflect.get(globalThis, 'events') as LynxFetchEvent[]).map(
          (event) => {
            try {
              event.respondWith(new Response('late'));
              return 'no error';
            } catch (error) {
              return [event.request.url, (error as DOMException).name];
            }
          },
        )
      ),
    ).toEqual([[`${appOrigin}/resources/card.lynxml`, 'InvalidStateError']]);
  });

  const answers = {
    'a rejected promise': () => Promise.reject(new Error('offline')),
    'an error response': () => Response.error(),
    'a value that is not a Response': () => 'text' as unknown as Response,
    'a response whose body was read': async () => {
      const response = new Response('used');
      await response.text();
      return response;
    },
  };
  for (const [name, answer] of Object.entries(answers)) {
    test(`with ${name} fails the load, and the next view asks again`, async ({ page }) => {
      const failures = await openShell(page);
      await page.evaluate((answer) => {
        // The source of one of the functions above.
        const respond = Function(`return (${answer})()`) as () => Response;
        document.body.addEventListener('fetch', (event) => {
          (event as LynxFetchEvent).respondWith(respond());
        }, { once: true });
      }, answer.toString());
      await addView(page, { id: 'failed' });
      await expect.poll(() => failures.map(({ name }) => name))
        .toContain('TypeError');
      await addView(page, { id: 'next' });
      await expect(target(page, 'next')).toBeVisible();
      await expect(target(page, 'failed')).toHaveCount(0);
    });
  }

  test('with a status that is not 200 fails the load with its text', async ({ page }) => {
    const failures = await openShell(page);
    await page.evaluate(() => {
      document.body.addEventListener('fetch', (event) => {
        (event as LynxFetchEvent).respondWith(
          new Response('missing', { status: 404, statusText: 'Not Found' }),
        );
      }, { once: true });
    });
    await addView(page, { id: 'failed' });
    await expect.poll(() => failures.map(({ message }) => message).join('\n'))
      .toContain('Failed to fetch template: Not Found');
    await addView(page, { id: 'next' });
    await expect(target(page, 'next')).toBeVisible();
  });

  test('with one Response for two urls loads the first alone, and the second can be asked for again', async ({ page }) => {
    const failures = await openShell(page);
    await page.evaluate((card) => {
      const shared = new Response(card);
      let left = 2;
      document.body.addEventListener('fetch', (event) => {
        if (left-- > 0) (event as LynxFetchEvent).respondWith(shared);
      });
    }, CARD);
    await addView(page, { id: 'first' }, '/resources/first.lynxml');
    await addView(page, { id: 'second' }, '/resources/second.lynxml');
    await expect(target(page, 'first')).toBeVisible();
    await expect.poll(() => failures.length).toBeGreaterThan(0);
    await expect(target(page, 'second')).toHaveCount(0);
    await addView(page, { id: 'next' }, '/resources/second.lynxml');
    await expect(target(page, 'next')).toBeVisible();
  });
});

test('a url with credentials fails each view without a request', async ({ page }) => {
  const failures = await openShell(page);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const url = appOrigin.replace('//', '//user:secret@') + '/dist/card.lynxml';
  await addView(page, { id: 'first' }, url);
  await expect.poll(() => failures.map(({ name }) => name))
    .toContain('TypeError');
  failures.length = 0;
  await addView(page, { id: 'second' }, url);
  await expect.poll(() => failures.map(({ name }) => name))
    .toContain('TypeError');
  expect(requests.filter((request) => request.includes('card.lynxml')))
    .toEqual([]);
});

test.describe('a script the background script loads', () => {
  /** Load `urls` one after the other, and report what the callback is given. */
  const openLoader = async (page: Page, urls: string[]) => {
    const reports = collectReports(page);
    await serveLynxXML(
      page,
      lynxXML({
        main: `globalThis.renderPage = () => {
          __CreatePage('0', 0);
          __FlushElementTree();
        };`,
        background: `
          const urls = ${JSON.stringify(urls)};
          const next = () => {
            const url = urls.shift();
            if (!url) return;
            lynx.getNativeApp().loadScriptAsync(url, (message, bundle) => {
              report(message, bundle && bundle.init({ tt: { NativeModules: {} } }));
              next();
            });
          };
          next();`,
      }),
    );
    await page.goto('/', { waitUntil: 'load' });
    await page.evaluate(() => {
      const urls: string[] = [];
      Object.assign(globalThis, { urls });
      document.body.addEventListener('fetch', (event) => {
        const fetchEvent = event as LynxFetchEvent;
        const { url } = fetchEvent.request;
        if (url.endsWith('.lynxml')) return;
        urls.push(new URL(url).pathname);
        if (url.includes('answered')) {
          fetchEvent.respondWith(new Response('module.exports = 42;'));
        } else if (url.includes('rejected')) {
          fetchEvent.respondWith(Promise.reject(new Error('offline')));
        } else if (url.includes('error')) {
          fetchEvent.respondWith(Response.error());
        }
      });
    });
    await page.route(
      '**/scripts/*.js',
      (route) =>
        route.request().url().includes('missing')
          ? route.fulfill({ status: 404 })
          : route.fulfill({
            contentType: 'text/javascript',
            body: 'module.exports = "network";',
          }),
    );
    await addView(page);
    return reports;
  };
  const urls = (page: Page) =>
    page.evaluate(() => Reflect.get(globalThis, 'urls') as string[]);

  test('is what a listener responds with, or comes from the network', async ({ page }) => {
    const reports = await openLoader(page, [
      `${appOrigin}/scripts/answered.js`,
      `${appOrigin}/scripts/plain.js`,
    ]);
    await expect.poll(() => reports).toEqual([[null, 42], [null, 'network']]);
    expect(await urls(page)).toEqual([
      '/scripts/answered.js',
      '/scripts/plain.js',
    ]);
  });

  test('that cannot be loaded gives the callback a message and no bundle', async ({ page }) => {
    const reports = await openLoader(page, [
      `${appOrigin}/scripts/rejected.js`,
      `${appOrigin}/scripts/error.js`,
      `${appOrigin}/scripts/missing.js`,
      `${appOrigin.replace('//', '//user:secret@')}/scripts/credentials.js`,
      `${appOrigin}/scripts/answered.js`,
    ]);
    await expect.poll(() => reports).toEqual([
      [expect.stringContaining('offline'), null],
      [expect.any(String), null],
      [expect.stringContaining('status: 404'), null],
      [expect.any(String), null],
      [null, 42],
    ]);
    expect(await urls(page)).not.toContain('/scripts/credentials.js');
  });
});
