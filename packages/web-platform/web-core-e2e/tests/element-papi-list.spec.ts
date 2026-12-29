// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `update-list-info` of a `list`: updates written before the list is filled are
// merged, and the callbacks filed last are the ones that are called.
//
// The cases come from the two list tests of `web-core/tests/element-apis.spec.ts`.
// Every cell is inside the view, so a runtime that builds cells as they are
// needed builds them all.

import { expect, test } from '../fixtures.js';
import { openCard } from '../lynx-xml-card.js';

const CELL = `
const cell = (name) => {
  const item = __CreateElement('list-item', 0);
  __SetAttribute(item, 'item-key', name);
  __SetInlineStyles(item, 'width: 100px; height: 20px;');
  const text = __CreateText(0);
  __AppendElement(text, __CreateRawText(name));
  __AppendElement(item, text);
  return item;
};
const row = (position) => ({ position, type: 'cell', 'item-key': 'row-' + position });
const page = () => {
  const root = __CreatePage('0', 0);
  __SetInlineStyles(root, 'height: 300px;');
  return root;
};
const show = (root, list, id) => {
  __SetID(list, id);
  __SetInlineStyles(list, 'width: 100px; height: 100px;');
  __AppendElement(root, list);
};
`;

test.describe('Element PAPI: list updates', () => {
  test('an item removed before the list is filled is never asked for', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${CELL}
        globalThis.renderPage = () => {
          const root = page();
          const rows = [cell('a'), cell('b')];
          const list = __CreateList(0, (list, id, index) => {
            report('mount', index);
            __AppendElement(list, rows[index]);
            return __GetElementUniqueID(rows[index]);
          }, () => report('recycle'));
          show(root, list, 'list');
          __SetAttribute(list, 'update-list-info', { insertAction: [row(0), row(1)], removeAction: [] });
          __FlushElementTree();
          rows.shift();
          __SetAttribute(list, 'update-list-info', { insertAction: [], removeAction: [0] });
          __FlushElementTree();
          report('flushed');
        };`,
    });
    await expect(page.locator('#list')).toHaveText('b');
    await expect.poll(() => reports).toEqual([['flushed'], ['mount', 0]]);
  });

  test('removals and insertions are merged for each list, and the last callbacks are called', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${CELL}
        globalThis.renderPage = () => {
          const root = page();
          const [a, b, c, d, other] = ['a', 'b', 'c', 'd', 'other'].map(cell);
          const names = new Map([[a, 'a'], [b, 'b'], [c, 'c'], [d, 'd']]
            .map(([item, name]) => [__GetElementUniqueID(item), name]));
          const mount = (items, label) => (list, id, index) => {
            report(label, index);
            __AppendElement(list, items[index]);
            return __GetElementUniqueID(items[index]);
          };
          const recycle = (list, id, sign) => report('recycle', names.get(sign));
          const list = __CreateList(0, mount([a, b, c], 'first'), recycle);
          const second = __CreateList(0, mount([other], 'other'), () => {});
          show(root, list, 'list');
          show(root, second, 'second');
          __SetAttribute(list, 'update-list-info', { insertAction: [row(0), row(1), row(2)], removeAction: [] });
          __SetAttribute(second, 'update-list-info', { insertAction: [row(0)], removeAction: [] });
          const button = __CreateView(0);
          __SetID(button, 'button');
          __SetInlineStyles(button, 'width: 100px; height: 50px;');
          __AppendElement(root, button);
          __AddEventListener(button, 'tap', () => {
            // a b c, then b x c, then d c b: the x is never asked for.
            __SetAttribute(list, 'update-list-info', { removeAction: [0], insertAction: [row(1)] });
            __SetAttribute(second, 'update-list-info', { removeAction: [0], insertAction: [] });
            __SetAttribute(list, 'update-list-info', { removeAction: [0, 1], insertAction: [row(0), row(2)] });
            __UpdateListCallbacks(list, mount([d, c, b], 'second'), recycle);
            __FlushElementTree();
          }, {});
          __FlushElementTree();
        };`,
    });
    await expect(page.locator('#list')).toHaveText('abc');
    await expect(page.locator('#second')).toHaveText('other');
    await expect.poll(() => reports.length).toBe(4);
    reports.length = 0;

    await page.locator('#button').click();
    await expect(page.locator('#list')).toHaveText('dcb');
    await expect(page.locator('#second')).toHaveText('');
    await expect.poll(() => reports).toEqual([
      ['recycle', 'a'],
      ['recycle', 'b'],
      ['second', 0],
      ['second', 2],
    ]);
  });
});
