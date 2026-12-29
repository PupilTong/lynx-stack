// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The modules a view gives the background script by URL: their initial data, the
// events of the page, and a module that takes the place of the card's console.
//
// The cases come from `web-core/tests/create-native-app.spec.ts`,
// `lynx-view-native-modules-init-data.spec.ts` and `chunk-loading.spec.ts`.

import type { LynxFetchEvent, LynxViewElement } from '@lynx-js/web-core/client';
import type { Page } from '@playwright/test';

import { expect, test, viewTag } from '../fixtures.js';
import {
  addView,
  collectReports,
  EMPTY_PAGE,
  lynxXML,
  openCardInView,
  serveLynxXML,
} from '../lynx-xml-card.js';

const moduleUrl = (source: string) =>
  `data:text/javascript,${encodeURIComponent(source)}`;

/** Gives the card the third argument of its factory. */
const PROBE = moduleUrl('export default (modules, call, context) => context;');

const send = (page: Page, view: string, name: string, data: unknown) =>
  page.locator(`#${view}`).evaluate((element, [name, data]) => {
    (element as LynxViewElement).sendNativeModuleEvent(name, data);
  }, [name, data] as const);

test('each module has its own initial data, whatever its type', async ({ page }) => {
  const names = ['None', 'Null', 'False', 'Zero', 'Data'];
  const data = { city: 'beijing', options: { theme: 'light', tags: ['a'] } };
  const reports = await openCardInView(page, {
    main: EMPTY_PAGE,
    background: `
      for (const name of ${JSON.stringify(names)}) {
        const { initData } = NativeModules[name];
        report(name, typeof initData, initData ?? null);
      }`,
  }, {
    properties: {
      nativeModulesMap: Object.fromEntries(names.map((name) => [name, PROBE])),
      nativeModulesInitData: { Null: null, False: false, Zero: 0, Data: data },
    },
  });
  await expect.poll(() => reports).toEqual([
    ['None', 'undefined', null],
    ['Null', 'object', null],
    ['False', 'boolean', false],
    ['Zero', 'number', 0],
    ['Data', 'object', data],
  ]);
});

test('the initial data is that of the time the card starts, and the next card has the new one', async ({ page }) => {
  const reports = collectReports(page);
  await serveLynxXML(
    page,
    lynxXML({
      main: `_I18nResourceTranslation({});${EMPTY_PAGE}`,
      background: `report(NativeModules.Probe.initData);`,
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate(() => {
    // The main-thread script asks for a resource as it starts, before the
    // background script does.
    document.addEventListener('i18nResourceMissed', ({ target }) => {
      Object.assign(target!, { nativeModulesInitData: { Probe: 'second' } });
    });
  });
  await addView(page, {
    properties: {
      nativeModulesMap: { Probe: PROBE },
      nativeModulesInitData: { Probe: 'first' },
    },
  });
  await expect.poll(() => reports).toEqual([['first']]);
  await page.locator('#view').evaluate((view) =>
    (view as LynxViewElement).reload()
  );
  await expect.poll(() => reports).toEqual([['first'], ['second']]);
});

test('an event sent before the background script starts waits for the module, and one to a view that is not shown is dropped', async ({ page }) => {
  const reports = collectReports(page);
  await serveLynxXML(
    page,
    lynxXML({
      main: `_I18nResourceTranslation({});${EMPTY_PAGE}`,
      background: `
        NativeModules.Probe.setEventHandler((data) => report('card', data));
        report('ready');`,
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate((tag) => {
    const view = document.createElement(tag) as LynxViewElement;
    view.sendNativeModuleEvent('Probe', 'dropped');
    document.addEventListener('i18nResourceMissed', ({ target }) => {
      (target as LynxViewElement).sendNativeModuleEvent('Probe', {
        nested: { theme: 'dark' },
      });
    });
  }, viewTag());
  await addView(page, {
    properties: {
      nativeModulesMap: {
        Probe: moduleUrl(`export default (modules, call, context) => {
          context.setEventHandler((data) => {
            console.log('card report:' + JSON.stringify(['module', data]));
          });
          return context;
        };`),
      },
    },
  });
  await expect.poll(() => reports.toSorted()).toEqual([
    ['module', { nested: { theme: 'dark' } }],
    ['ready'],
  ]);
  await send(page, 'view', 'Probe', 'late');
  await expect.poll(() => reports.at(-1)).toEqual(['card', 'late']);
});

test('an event reaches the module of its name in its view, by the handler set last', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const reports = collectReports(page);
  await serveLynxXML(
    page,
    lynxXML({
      main: EMPTY_PAGE,
      background: `
        const { A, B } = NativeModules;
        const { view } = A.initData;
        const hear = (name) => (data) => report(view, name, data);
        B.setEventHandler(hear('B'));
        A.setEventHandler((data) => {
          hear('A')(data);
          if (data === 'replace') A.setEventHandler(hear('replaced'));
          if (data === 'throw') throw new Error('handler failure');
          if (data === 'clear') A.setEventHandler(undefined);
        });
        report(view, 'ready');`,
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  for (const id of ['first', 'second']) {
    await addView(page, {
      id,
      attributes: { 'lynx-group-id': '1' },
      properties: {
        nativeModulesMap: { A: PROBE, B: PROBE },
        nativeModulesInitData: { A: { view: id } },
      },
    });
  }
  await expect.poll(() => reports).toHaveLength(2);
  reports.length = 0;

  await send(page, 'first', 'Unknown', 0);
  await send(page, 'first', 'A', 'throw');
  await send(page, 'first', 'B', 1);
  await send(page, 'first', 'A', 'replace');
  await send(page, 'first', 'A', 2);
  await expect.poll(() => reports).toEqual([
    ['first', 'A', 'throw'],
    ['first', 'B', 1],
    ['first', 'A', 'replace'],
    ['first', 'replaced', 2],
  ]);
  expect(errors.filter((text) => text.includes('handler failure')))
    .toHaveLength(1);
  reports.length = 0;

  await send(page, 'second', 'A', 'clear');
  await send(page, 'second', 'A', 3);
  await send(page, 'second', 'B', 4);
  await expect.poll(() => reports).toEqual([
    ['second', 'A', 'clear'],
    ['second', 'B', 4],
  ]);
});

test('LynxConsoleModule is the console of its card, also in a script loaded later, and not that of the Worker', async ({ page }) => {
  const texts: string[] = [];
  page.on('console', (message) => texts.push(message.text()));
  const print = (name: string) => `
    console.log('${name}');
    globalThis.console.log('worker ${name}');`;
  await serveLynxXML(
    page,
    lynxXML({
      main: EMPTY_PAGE,
      background: `${print('entry')}
        lynx.getNativeApp().loadScriptAsync('${new URL(
        '/later.js',
        'http://localhost',
      )}', (message, bundle) => {
          bundle.init({ tt: lynxCoreInject.tt });
        });`,
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate((source) => {
    document.addEventListener('fetch', (event) => {
      const fetchEvent = event as LynxFetchEvent;
      if (fetchEvent.request.url.endsWith('/later.js')) {
        fetchEvent.respondWith(new Response(source));
      }
    });
  }, print('later'));
  const consoleOf = (name: string) =>
    moduleUrl(`export default () => ({
      log: (...values) => console.log('${name}:', ...values),
    });`);
  for (
    const [id, nativeModulesMap] of Object.entries({
      first: { LynxConsoleModule: consoleOf('first') },
      second: { LynxConsoleModule: consoleOf('second') },
      plain: {},
    })
  ) {
    await addView(page, {
      id,
      attributes: { 'lynx-group-id': '1' },
      properties: { nativeModulesMap },
    });
  }
  const printed = () =>
    texts.filter((text) => /(entry|later)$/.test(text)).toSorted();
  await expect.poll(printed).toEqual([
    'entry',
    'first: entry',
    'first: later',
    'later',
    'second: entry',
    'second: later',
    ...Array.from({ length: 3 }, () => 'worker entry'),
    ...Array.from({ length: 3 }, () => 'worker later'),
  ]);
});
