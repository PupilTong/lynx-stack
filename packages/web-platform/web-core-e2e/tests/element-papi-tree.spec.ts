// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The Element PAPIs that change the tree, called by a card's main-thread script:
// what `__GetChildren` answers after each call, and the order of the boxes on the
// screen.
//
// The cases come from `web-core/tests/element-apis.spec.ts` and
// `testing-library-port.spec.ts` (`__RemoveElement`).

import type { Page } from '@playwright/test';
import { expect, test, viewTag } from '../fixtures.js';
import { BOX, openCard } from '../lynx-xml-card.js';

/** `column(name)` makes a view for boxes; `ids(parent)` lists its children. */
const HELPERS = `
${BOX}
const ids = (parent) => __GetChildren(parent).map((child) => __GetID(child)).join(' ');
const column = (name) => {
  const view = box(name);
  __SetInlineStyles(view, 'width: 100px; display: flex; flex-direction: column;');
  return view;
};
`;

const render = (body: string) =>
  `${HELPERS}
globalThis.renderPage = () => {
  const page = __CreatePage('0', 0);
  ${body}
  __FlushElementTree();
};`;

/** The ids of `candidates` that have a box, from top to bottom. */
const onScreen = (page: Page, candidates: string) =>
  page.evaluate(([ids, tag]) => {
    const root = document.querySelector(tag!)!.shadowRoot!;
    return ids!.split(' ')
      .map((id) => ({
        id,
        rect: root.querySelector(`[id="${id}"]`)?.getBoundingClientRect(),
      }))
      .filter(({ rect }) => rect !== undefined && rect.height > 0)
      .sort((one, other) => one.rect!.top - other.rect!.top)
      .map(({ id }) => id)
      .join(' ');
  }, [candidates, viewTag()]);

test.describe('Element PAPI: the tree', () => {
  test('__AppendElement, __InsertElementBefore and __RemoveElement place the children', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const rows = column('rows');
        __AppendElement(page, rows);
        const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => box(name));
        report('empty', __GetChildren(rows).length);
        __AppendElement(rows, a);
        __AppendElement(rows, b);
        report('append', ids(rows));
        __InsertElementBefore(rows, c, a);
        report('insert before', ids(rows));
        __InsertElementBefore(rows, d, null);
        report('insert at the end', ids(rows));
        __RemoveElement(rows, a);
        report('remove', ids(rows));
        __AppendElement(rows, c);
        report('append a child again', ids(rows));
      `),
    });
    await expect.poll(() => onScreen(page, 'a b c d')).toBe('b d c');
    await expect.poll(() => reports).toEqual([
      ['empty', 0],
      ['append', 'a b'],
      ['insert before', 'c a b'],
      ['insert at the end', 'c a b d'],
      ['remove', 'c b d'],
      ['append a child again', 'b d c'],
    ]);
  });

  test('elements removed after the first flush leave the screen', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        globalThis.renderPage = () => {
          const page = __CreatePage('0', 0);
          const rows = column('rows');
          __AppendElement(page, rows);
          const children = [0, 1, 2, 3, 4, 5].map((index) => box('child-' + index));
          for (const child of children) __AppendElement(rows, child);
          __AddEventListener(rows, 'tap', () => {
            __RemoveElement(rows, children[0]);
            __RemoveElement(rows, children[4]);
            __FlushElementTree();
            report(ids(rows));
          }, {});
          __FlushElementTree();
        };`,
    });
    const all = 'child-0 child-1 child-2 child-3 child-4 child-5';
    await expect.poll(() => onScreen(page, all)).toBe(all);
    await page.locator('#rows').click();
    await expect.poll(() => onScreen(page, all))
      .toBe('child-1 child-2 child-3 child-5');
    await expect.poll(() => reports).toEqual([[
      'child-1 child-2 child-3 child-5',
    ]]);
  });

  test('__ReplaceElement and __SwapElement keep the places of the others', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const rows = column('rows');
        __AppendElement(page, rows);
        const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => box(name));
        for (const child of [a, b, c]) __AppendElement(rows, child);
        __ReplaceElement(d, b);
        report('replace', ids(rows));
        __SwapElement(a, d);
        report('swap neighbours', ids(rows));
        __SwapElement(d, c);
        report('swap the ends', ids(rows));
      `),
    });
    await expect.poll(() => onScreen(page, 'a b c d')).toBe('c a d');
    await expect.poll(() => reports).toEqual([
      ['replace', 'a d c'],
      ['swap neighbours', 'd a c'],
      ['swap the ends', 'c a d'],
    ]);
  });

  test('__ReplaceElements replaces, reorders and appends children', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const rows = column('rows');
        __AppendElement(page, rows);
        const [a, b, c, d, e, f, g] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => box(name));
        const replace = (label, children, old) => {
          __ReplaceElements(rows, children, old);
          report(label, ids(rows));
        };
        replace('append three', [a, b, c], null);
        replace('reverse', [c, b, a], [a, b, c]);
        replace('replace all', [d, e, f], [c, b, a]);
        __FlushElementTree();
        replace('put the first ones back', [a, b, c], [d, e, f]);
        for (let i = 0; i < 4; i += 1) __ReplaceElements(rows, [a, b, c], [a, b, c]);
        report('the same children', ids(rows));
        replace('replace two by four', [a, b, d, e], [a, b]);
        __FlushElementTree();
        replace('append one', [f], null);
        replace('replace one', [g], [d]);
      `),
    });
    await expect.poll(() => onScreen(page, 'a b c d e f g')).toBe(
      'a b g e c f',
    );
    await expect.poll(() => reports).toEqual([
      ['append three', 'a b c'],
      ['reverse', 'c b a'],
      ['replace all', 'd e f'],
      ['put the first ones back', 'a b c'],
      ['the same children', 'a b c'],
      ['replace two by four', 'a b d e c'],
      ['append one', 'a b d e c f'],
      ['replace one', 'a b g e c f'],
    ]);
  });

  test('__ReplaceElements reorders some of the children', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const rows = column('rows');
        __AppendElement(page, rows);
        const [a, b, c, d, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => box(name));
        const replace = (children, old) => {
          __ReplaceElements(rows, children, old);
          __FlushElementTree();
          report(ids(rows));
        };
        replace([a, b, c, d, e], null);
        replace([b, a, c], [a, b, c]);
        replace([b, a, d, c], [b, a, c, d]);
        replace([f], null);
        replace([b, d, c, a, e], [b, a, d, c, e]);
      `),
    });
    await expect.poll(() => onScreen(page, 'a b c d e f')).toBe('b d c a e f');
    await expect.poll(() => reports).toEqual([
      ['a b c d e'],
      ['b a c d e'],
      ['b a d c e'],
      ['b a d c e f'],
      ['b d c a e f'],
    ]);
  });

  test('__ReplaceElements takes an element in place of a list', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const rows = column('rows');
        __AppendElement(page, rows);
        const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => box(name));
        for (const child of [a, b, c, d]) __AppendElement(rows, child);
        __ReplaceElements(rows, d, b);
        report(ids(rows));
        __ReplaceElements(rows, a, a);
        __ReplaceElements(rows, a, a);
        report(ids(rows));
      `),
    });
    await expect.poll(() => onScreen(page, 'a b c d')).toBe('a d c');
    await expect.poll(() => reports).toEqual([['a d c'], ['a d c']]);
  });

  test('__QuerySelector finds elements at any depth', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const rows = column('rows');
        const inner = column('inner');
        const [a, b, c] = ['a', 'b', 'c'].map((name) => box(name));
        __AppendElement(page, rows);
        __AppendElement(rows, a);
        __AppendElement(rows, inner);
        __AppendElement(inner, b);
        __FlushElementTree();
        const find = (from, selector) => {
          const found = __QuerySelector(from, selector, {});
          return found ? __GetID(found) : null;
        };
        report(find(page, '#a'), find(page, '#b'), find(inner, '#b'));
        report(find(page, '#none'), find(page, '#c'), find(inner, '#a'));
        report(__QuerySelector(page, '#b', {}) === b);
      `),
    });
    await expect.poll(() => reports).toEqual([
      ['a', 'b', 'b'],
      [null, null, null],
      [true],
    ]);
    await expect.poll(() => onScreen(page, 'a b c')).toBe('a b');
  });
});
