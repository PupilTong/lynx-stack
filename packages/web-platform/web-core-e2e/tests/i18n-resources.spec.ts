// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The I18n resources a view gives its card: what `_I18nResourceTranslation` of the
// main-thread script answers, what the background script is given then, and the
// event of the view for resources it does not have.
//
// The cases come from `web-core/tests/I18n.spec.ts`.

import type { LynxViewElement } from '@lynx-js/web-core/client';

import { expect, test } from '../fixtures.js';
import { BOX, openCardInView } from '../lynx-xml-card.js';

const ENGLISH = { locale: 'en', channel: 'default', fallback_url: '' };
const FRENCH = { ...ENGLISH, locale: 'fr' };

test('a look-up finds the resources of the view and of updateI18nResources, and one that finds none is an event', async ({ page }) => {
  const reports = await openCardInView(page, {
    main: `${BOX}
      globalThis.renderPage = () => {
        const page = __CreatePage('0', 0);
        for (const [name, options] of Object.entries(${
      JSON.stringify({ english: ENGLISH, french: FRENCH })
    })) {
          __AddEventListener(box(name, page), 'tap', () => {
            report('main', name, _I18nResourceTranslation(options) ?? null);
          }, {});
        }
        __FlushElementTree();
      };`,
    background: `
      lynx.getJSModule('GlobalEventEmitter').addListener('onI18nResourceReady', () => {
        report('background', lynx.getNativeLynx().getI18nResource() ?? null);
      });`,
  }, {
    attributes: { style: 'height: 100px;' },
    properties: {
      initI18nResources: [{ options: ENGLISH, resource: { key: 'value' } }],
    },
  });
  await page.locator('#view').evaluate((view) => {
    const missed: unknown[] = [];
    Object.assign(globalThis, { missed });
    view.addEventListener('i18nResourceMissed', (event) => {
      missed.push((event as CustomEvent).detail);
    });
  });
  const missed = () =>
    page.evaluate(() => Reflect.get(globalThis, 'missed') as unknown[]);
  const expectReports = async (...expected: unknown[]) => {
    await expect.poll(() => reports.toSorted()).toEqual(expected);
    reports.length = 0;
  };

  await page.locator('#english').click();
  await expectReports(['background', { key: 'value' }], [
    'main',
    'english',
    { key: 'value' },
  ]);
  expect(await missed()).toEqual([]);

  await page.locator('#french').click();
  await expectReports(['background', null], ['main', 'french', null]);
  await expect.poll(missed).toEqual([FRENCH]);

  await page.locator('#view').evaluate((view, options) => {
    (view as LynxViewElement).updateI18nResources(
      [{ options, resource: { key: 'valeur' } }],
      options,
    );
  }, FRENCH);
  await expectReports(['background', { key: 'valeur' }]);
  await page.locator('#french').click();
  await expectReports(['background', { key: 'valeur' }], [
    'main',
    'french',
    { key: 'valeur' },
  ]);
  expect(await missed()).toEqual([FRENCH]);
});
