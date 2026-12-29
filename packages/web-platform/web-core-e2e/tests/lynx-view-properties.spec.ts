// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Properties and attributes of the view that decide how its card runs:
// `isProfiling`, `lynxGroupScope` and `mainThreadModules`.
//
// The cases come from `web-core/tests/lynx-view-profiling.spec.ts`,
// `page-worker-group.spec.ts` and `main-thread-modules.spec.ts`.

import type { LynxViewElement } from '@lynx-js/web-core/client';
import type { Page } from '@playwright/test';

import { expect, test, viewTag } from '../fixtures.js';
import {
  addView,
  BOX,
  collectReports,
  lynxXML,
  openCard,
  openCardInView,
  serveLynxXML,
} from '../lynx-xml-card.js';

const PAGE = `${BOX}
globalThis.renderPage = () => {
  const target = box('target', __CreatePage('0', 0));
  __AddEvent(target, 'bindEvent', 'tap', 'tap');
  __FlushElementTree();
};`;

test.describe('isProfiling', () => {
  test('is true for the attribute is-profiling, unless its value is false', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    expect(
      await page.evaluate((tag) => {
        const container = document.createElement('div');
        return [
          '',
          'is-profiling',
          'is-profiling="true"',
          'is-profiling="false"',
        ].map((attribute) => {
          container.innerHTML = `<${tag} ${attribute}></${tag}>`;
          return (container.firstElementChild as LynxViewElement).isProfiling;
        });
      }, viewTag()),
    ).toEqual([false, true, true, false]);
  });

  test('is reflected in the attribute', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    expect(
      await page.evaluate((tag) => {
        const view = document.createElement(tag) as LynxViewElement;
        return [true, false].map((value) => {
          view.isProfiling = value;
          return view.hasAttribute('is-profiling');
        });
      }, viewTag()),
    ).toEqual([true, false]);
  });

  for (const first of [true, false]) {
    test(`stays ${first} in the background script when it changes, until the view reloads`, async ({ page }) => {
      const reports = await openCardInView(page, {
        main: PAGE,
        background: `
          const read = (when) => report(when, lynx.performance.isProfileRecording());
          read('start');
          lynxCoreInject.tt.publishEvent = () => read('tap');`,
      }, {
        attributes: { style: 'height: 100px;' },
        properties: { isProfiling: first },
      });
      await expect.poll(() => reports).toEqual([['start', first]]);
      await page.locator('#view').evaluate((view, value) => {
        (view as LynxViewElement).isProfiling = value;
      }, !first);
      await page.locator('#target').click();
      await expect.poll(() => reports).toEqual([
        ['start', first],
        ['tap', first],
      ]);
      await page.locator('#view').evaluate((view) =>
        (view as LynxViewElement).reload()
      );
      await expect.poll(() => reports.slice(2)).toEqual([['start', !first]]);
    });
  }
});

test.describe('lynxGroupScope', () => {
  test('is document by default, and is reflected in the attribute', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    expect(
      await page.evaluate((tag) => {
        const view = document.createElement(tag) as LynxViewElement;
        const byDefault = view.lynxGroupScope;
        view.lynxGroupScope = 'page';
        const attribute = view.getAttribute('lynx-group-scope');
        view.lynxGroupScope = undefined;
        return [byDefault, attribute, view.hasAttribute('lynx-group-scope')];
      }, viewTag()),
    ).toEqual(['document', 'page', false]);
  });

  const warnings = (page: Page) => {
    const texts: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'warning') texts.push(message.text());
    });
    return () => texts.join('\n');
  };
  for (
    const [name, attributes, text] of [
      [
        'page without a group id',
        { 'lynx-group-scope': 'page' },
        'lynx-group-id',
      ],
      [
        'a value that is not known',
        { 'lynx-group-scope': 'origin', 'lynx-group-id': '1' },
        'Unknown lynx-group-scope "origin"',
      ],
    ] as const
  ) {
    test(`${name} is warned about, and the card runs`, async ({ page }) => {
      const warned = warnings(page);
      const reports = await openCardInView(page, {
        main: PAGE,
        background: `report('background');`,
      }, { attributes });
      await expect.poll(() => reports).toEqual([['background']]);
      await expect.poll(warned).toContain(text);
    });
  }

  for (const scope of ['document', 'page']) {
    test(`a view of a ${scope} group removed before it starts leaves the others running`, async ({ page }) => {
      const reports = collectReports(page);
      await serveLynxXML(
        page,
        lynxXML({
          main: PAGE,
          background: `
            report('start');
            lynxCoreInject.tt.publishEvent = () => report('tap');`,
        }),
      );
      await page.goto('/', { waitUntil: 'load' });
      const attributes = {
        'lynx-group-id': '1',
        'lynx-group-scope': scope,
        style: 'height: 100px;',
      };
      await addView(page, { id: 'first', attributes });
      await expect.poll(() => reports).toEqual([['start']]);
      await page.evaluate(([tag, attributes]) => {
        const view = document.createElement(tag);
        for (const [name, value] of Object.entries(attributes)) {
          view.setAttribute(name, value);
        }
        document.body.append(view);
        view.setAttribute('url', '/resources/card.lynxml');
        view.remove();
      }, [viewTag(), attributes] as const);
      await addView(page, { id: 'last', attributes });
      await expect.poll(() => reports).toEqual([['start'], ['start']]);
      await page.locator('#first #target').click();
      await expect.poll(() => reports).toEqual([['start'], ['start'], ['tap']]);
    });
  }
});

test('lynx.module() answers undefined for a module the view does not have', async ({ page }) => {
  const reports = await openCard(page, {
    main: `report(typeof lynx.module('DeviceInfo'));${PAGE}`,
  });
  await expect.poll(() => reports).toEqual([['undefined']]);
});
