// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Inline styles a card's main-thread script sets with the Element PAPIs, as a
// string, as an object and by property, and what the script reads of the computed
// style.
//
// The cases come from `web-core/tests/element-apis.spec.ts`. The unit tests
// compare the text of the `style` attribute; these compare the boxes.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures.js';
import { openCard, openCardInView } from '../lynx-xml-card.js';

const render = (body: string) =>
  `const target = (page, set) => {
  const view = __CreateView(0);
  __SetID(view, 'target');
  __AppendElement(page, view);
  set(view);
};
globalThis.renderPage = () => {
  const page = __CreatePage('0', 0);
  ${body}
  __FlushElementTree();
};`;

const SMALL_VIEW = {
  attributes: { style: 'width: 300px; height: 200px;' },
  properties: { transformVW: true, transformVH: true },
};

/** The box of the element `#target` against the view's, in whole pixels. */
const targetBox = (page: Page) =>
  page.locator('#target').evaluate((element) => {
    const view = (element.getRootNode() as ShadowRoot).host
      .getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return [
      box.left - view.left,
      box.top - view.top,
      box.width,
      box.height,
    ].map(Math.round);
  });

test.describe('Element PAPI: inline styles', () => {
  test('__SetInlineStyles takes a string, and an undefined value clears it', async ({ page }) => {
    await openCard(page, {
      main: render(`
        __SetInlineStyles(page, 'height: 200px;');
        target(page, (view) => {
          __SetInlineStyles(view, 'border: 7px solid red; margin-left: 50px;');
          __SetInlineStyles(view, undefined);
          __SetInlineStyles(view, 'width: 80px; height: 40px; background-color: rgb(1, 2, 3);');
        });
      `),
    });
    await expect(page.locator('#target')).toHaveCSS(
      'background-color',
      'rgb(1, 2, 3)',
    );
    expect(await targetBox(page)).toEqual([0, 0, 80, 40]);
  });

  test('__SetInlineStyles takes an object with names in camel case, in its order', async ({ page }) => {
    await openCard(page, {
      main: render(`
        __SetInlineStyles(page, 'height: 200px;');
        target(page, (view) => __SetInlineStyles(view, {
          margin: '10px',
          marginTop: '20px',
          marginLeft: '30px',
          width: '80px',
          height: '40px',
          backgroundColor: 'rgb(1, 2, 3)',
        }));
      `),
    });
    await expect(page.locator('#target')).toHaveCSS(
      'background-color',
      'rgb(1, 2, 3)',
    );
    expect(await targetBox(page)).toEqual([30, 20, 80, 40]);
  });

  test('__AddInlineStyle sets one property by its name', async ({ page }) => {
    await openCard(page, {
      main: render(`
        target(page, (view) => {
          __SetInlineStyles(view, 'width: 80px; height: 10px;');
          __AddInlineStyle(view, 'height', '40px');
          __AddInlineStyle(view, 'background-color', 'rgb(1, 2, 3)');
        });
      `),
    });
    await expect(page.locator('#target')).toHaveCSS(
      'background-color',
      'rgb(1, 2, 3)',
    );
    expect(await targetBox(page)).toEqual([0, 0, 80, 40]);
  });

  for (
    const [name, set] of [
      ['a string', `__SetInlineStyles(view, 'width: 50vw; height: 100vh;')`],
      [
        'an object',
        `__SetInlineStyles(view, { width: '50vw', height: '100vh' })`,
      ],
    ] as const
  ) {
    test(`vw and vh in ${name} are of the view with transformVW and transformVH`, async ({ page }) => {
      await openCardInView(
        page,
        { main: render(`target(page, (view) => ${set});`) },
        SMALL_VIEW,
      );
      await expect(page.locator('#target')).toBeVisible();
      expect((await targetBox(page)).slice(2)).toEqual([150, 200]);
    });
  }

  test('the style attribute has the units of the browser, with transformVW and transformVH too', async ({ page }) => {
    await openCardInView(page, {
      main: render(`
        target(page, (view) => __SetAttribute(view, 'style', 'width: 50vw; height: 100vh; margin: 10rpx;'));
      `),
    }, SMALL_VIEW);
    await expect(page.locator('#target')).toBeVisible();
    const [width, height] = await page.evaluate(
      () => [innerWidth, innerHeight],
    );
    expect(await targetBox(page)).toEqual([
      0,
      0,
      Math.round(width! / 2),
      height,
    ]);
  });

  test('__GetComputedStyleByKey answers computed values by the name in kebab case', async ({ page }) => {
    const reports = await openCard(page, {
      main: `globalThis.renderPage = () => {
        const page = __CreatePage('0', 0);
        const view = __CreateView(0);
        __AppendElement(page, view);
        __SetInlineStyles(view, 'color: red; margin-top: 10px;');
        __FlushElementTree();
        report(...['color', 'margin-top', 'not-a-property', 'marginTop']
          .map((name) => __GetComputedStyleByKey(view, name)));
      };`,
    });
    await expect.poll(() => reports).toEqual([
      ['rgb(255, 0, 0)', '10px', '', ''],
    ]);
  });
});
