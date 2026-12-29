// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `getFields` of the native app, which a selector query of the background script
// ends in: a node named by its unique id, a query inside one element, and a
// selector that cannot be read.
//
// The cases come from `web-core/tests/get-fields.spec.ts`.

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures.js';
import { BOX, openCard } from '../lynx-xml-card.js';

/** The background script has `inner`, the unique id of the second of two parents. */
const open = (page: Page, background: string) =>
  openCard(page, {
    main: `${BOX}
      globalThis.renderPage = () => {
        const page = __CreatePage('0', 0);
        const [first, second] = ['first', 'second'].map((name) => {
          const parent = box(name, page);
          __AddDataset(box('target', parent), 'parent', name);
          return parent;
        });
        const context = lynx.getJSContext();
        context.addEventListener('ready', () => {
          context.dispatchEvent({ type: 'uid', data: { inner: __GetElementUniqueID(second) } });
        });
        __FlushElementTree();
      };`,
    background: `
      const [ID_SELECTOR, UNIQUE_ID] = [0, 2];
      const query = (type, identifier, fields, root) =>
        lynx.getNativeApp().getFields(type, identifier, '', true, fields, ({ data, status }) => {
          report(status.code, data);
        }, root);
      const context = lynx.getCoreContext();
      context.addEventListener('uid', ({ data: { inner } }) => {
        ${background}
      });
      context.dispatchEvent({ type: 'ready', data: {} });`,
  });

test('a query finds a node by its unique id, and looks inside its root alone', async ({ page }) => {
  const reports = await open(
    page,
    `query(UNIQUE_ID, String(inner), ['id', 'tag']);
      query(ID_SELECTOR, '#target', ['dataset'], inner);
      query(ID_SELECTOR, '#first', ['id'], inner);`,
  );
  await expect.poll(() => reports).toEqual([
    [0, { id: 'second', tag: 'view' }],
    [0, { dataset: { parent: 'second' } }],
    [2, null],
  ]);
});

test('a selector that cannot be read answers SELECTOR_NOT_SUPPORTED', async ({ page }) => {
  const reports = await open(page, `query(ID_SELECTOR, '[', ['id']);`);
  await expect.poll(() => reports.map(([code]) => code)).toEqual([5]);
});
