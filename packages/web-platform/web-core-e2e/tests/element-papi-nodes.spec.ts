// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// What a card's main-thread script reads back from an element it created: its
// tag, id, unique id, attributes and dataset.
//
// The cases come from `web-core/tests/element-apis.spec.ts` and
// `testing-library-port.spec.ts` (dataset, whitespace). The attributes of a card
// are not on the page's elements in every runtime, so the tests compare what the
// Element PAPIs answer.

import { expect, test } from '../fixtures.js';
import { openCard } from '../lynx-xml-card.js';

const render = (body: string) =>
  `globalThis.renderPage = () => {
  const page = __CreatePage('0', 0);
  ${body}
  __FlushElementTree();
};`;

test.describe('Element PAPI: elements', () => {
  test('__GetTag answers the Lynx tag of what each PAPI creates', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        report(
          __GetTag(page),
          __GetTag(__CreateView(0)),
          __GetTag(__CreateScrollView(0)),
          __GetTag(__CreateText(0)),
          __GetTag(__CreateImage(0)),
          __GetTag(__CreateRawText('content')),
          __GetTag(__CreateWrapperElement(0)),
          __GetTag(__CreateElement('view', 0)),
        );
      `),
    });
    await expect.poll(() => reports).toEqual([
      [
        'page',
        'view',
        'scroll-view',
        'text',
        'image',
        'raw-text',
        'wrapper',
        'view',
      ],
    ]);
  });

  test('__SetID sets the id and takes it away', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const view = __CreateView(0);
        __SetInlineStyles(view, 'width: 50px; height: 50px;');
        __AppendElement(page, view);
        __SetID(view, 'target');
        report(__GetID(view), __GetAttributeByName(view, 'id'));
        __AddEventListener(view, 'tap', () => {
          __SetID(view, null);
          __FlushElementTree();
          report(__GetAttributeByName(view, 'id'));
        }, {});
      `),
    });
    await page.locator('#target').click();
    await expect(page.locator('#target')).toHaveCount(0);
    await expect.poll(() => reports).toEqual([['target', 'target'], [null]]);
  });

  test('__GetElementUniqueID counts the elements up and answers -1 for anything else', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const [one, two] = [__CreateView(0), __CreateView(0)].map(__GetElementUniqueID);
        report(two - one);
        const list = __CreateList(0, () => {}, () => {});
        report(__GetElementUniqueID(page) >= 0, __GetElementUniqueID(list) >= 0);
        report(__GetElementUniqueID(null), __GetElementUniqueID(undefined), __GetElementUniqueID({}));
      `),
    });
    await expect.poll(() => reports).toEqual([[1], [true, true], [-1, -1, -1]]);
  });

  test('attributes are read back by name and in the list of names', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const text = __CreateText(0);
        __SetAttribute(text, 'test-attr', 'val');
        report(__GetAttributeByName(text, 'test-attr'), __GetAttributeNames(text).includes('test-attr'));
        __SetAttribute(text, 'test-attr', null);
        report(__GetAttributeByName(text, 'test-attr'), __GetAttributeNames(text).includes('test-attr'));
        __SetAttribute(page, 'test-attr', 'val');
        report(__GetAttributeByName(page, 'test-attr'));
      `),
    });
    await expect.poll(() => reports).toEqual([
      ['val', true],
      [null, false],
      ['val'],
    ]);
  });

  test('a boolean attribute of a scroll-view is read back', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const scroller = __CreateScrollView(0);
        __SetID(scroller, 'scroller');
        __SetAttribute(scroller, 'scroll-x', true);
        __AppendElement(page, scroller);
        report(__GetAttributeByName(scroller, 'scroll-x'));
      `),
    });
    await expect.poll(() => reports).toEqual([['true']]);
    await expect(page.locator('#scroller')).toHaveCSS('overflow-x', 'scroll');
  });

  test('a raw text keeps the spaces of its text attribute', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const text = __CreateText(0);
        const raw = __CreateRawText('  Step 1 of 4');
        __SetID(text, 'step');
        __AppendElement(text, raw);
        __AppendElement(page, text);
        report(__GetAttributeByName(raw, 'text'));
      `),
    });
    await expect.poll(() => reports).toEqual([['  Step 1 of 4']]);
    await expect(page.locator('#step')).toHaveText('Step 1 of 4');
  });

  test('a dataset is set as a whole and by key', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const text = __CreateText(0);
        __SetDataset(text, { test: 'test-value' });
        report(__GetDataset(text));
        __AddDataset(text, 'test1', 'test-value1');
        report(__GetDataset(text));
      `),
    });
    await expect.poll(() => reports).toEqual([
      [{ test: 'test-value' }],
      [{ test: 'test-value', test1: 'test-value1' }],
    ]);
  });

  test('__SetDataset replaces the dataset an element has', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const text = __CreateText(0);
        __SetDataset(text, { test: 'test-value' });
        __SetDataset(text, { count: 2, list: [1, { a: true }] });
        report(__GetDataset(text));
      `),
    });
    await expect.poll(() => reports).toEqual([
      [{ count: 2, list: [1, { a: true }] }],
    ]);
  });

  test('__GetDataByKey answers one entry of the dataset', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const text = __CreateText(0);
        __AddDataset(text, 'test1', 'test-value1');
        report(__GetDataByKey(text, 'test1'));
      `),
    });
    await expect.poll(() => reports).toEqual([['test-value1']]);
  });
});
