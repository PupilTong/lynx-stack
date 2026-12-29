// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `lynx.getEngine()` of the main-thread script: a card without a framework hears
// `__RenderPage` and `__UpdatePage` there, and `renderPage` and `updatePage` are
// called where it does not.
//
// The cases come from `web-core/tests/engine-context.spec.ts`. The unit tests
// dispatch on the context themselves, which a card cannot; here the view's own
// events and updates do.

import type { Page } from '@playwright/test';
import { expect, test, viewTag } from '../fixtures.js';
import { openCard } from '../lynx-xml-card.js';

const HELPERS = `
const engine = lynx.getEngine();
const render = () => {
  __CreatePage('0', 0);
  __FlushElementTree();
};
`;

const updateData = (page: Page, data: Record<string, unknown>) =>
  page.evaluate(([tag, data]) => {
    const view = document.querySelector(tag as string) as
      & HTMLElement
      & { updateData(data: unknown): void };
    view.updateData(data);
  }, [viewTag(), data] as const);

test.describe('lynx.getEngine()', () => {
  test('is another object than lynx.getNative() and lynx.getJSContext()', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        report(
          lynx.getEngine() === engine,
          engine === lynx.getNative(),
          engine === lynx.getJSContext(),
        );
        globalThis.renderPage = render;`,
    });
    await expect.poll(() => reports).toEqual([[true, false, false]]);
  });

  test('has no dispatchEvent', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        report('dispatchEvent' in engine);
        globalThis.renderPage = render;`,
    });
    await expect.poll(() => reports).toEqual([[false]]);
  });

  test('renderPage is called with the data where nothing hears __RenderPage', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        engine.addEventListener('__UpdatePage', () => report('update'));
        globalThis.renderPage = (data) => {
          report('renderPage', data);
          render();
        };`,
    });
    await expect.poll(() => reports).toEqual([
      ['renderPage', { mockData: 'mockData' }],
    ]);
  });

  test('every listener of __RenderPage hears it, and renderPage is not called', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        globalThis.renderPage = () => report('renderPage');
        engine.addEventListener('__RenderPage', (event) => {
          report('one', event.data[0]);
          render();
        });
        engine.addEventListener('__RenderPage', () => report('two'));
        engine.addEventListener('__RenderPage', () => report('capture'), { capture: true });
        engine.addEventListener('__RenderPage', undefined);
        engine.addEventListener('__UpdatePage', () => report('update'));`,
    });
    // The place of the capture listener is left open: Chrome calls the listeners
    // of a target outside a tree as they were added, whatever their phase.
    const [bubble, capture] = [false, true].map((captures) => () =>
      reports.filter(([name]) => (name === 'capture') === captures)
    );
    await expect.poll(bubble!).toEqual([
      ['one', { mockData: 'mockData' }],
      ['two'],
    ]);
    await expect.poll(capture!).toEqual([['capture']]);
  });

  test('the event of __RenderPage has its origin, and the data alone in a list', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        engine.addEventListener('__RenderPage', (event) => {
          report(event.type, event.origin, event.data);
          render();
        });`,
    });
    await expect.poll(() => reports).toEqual([
      ['__RenderPage', 'ENGINECONTEXT', [{ mockData: 'mockData' }]],
    ]);
  });

  test('a listener that throws does not stop the next one', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        engine.addEventListener('__RenderPage', () => { throw new Error('boom'); });
        engine.addEventListener('__RenderPage', () => {
          report('next');
          render();
        });`,
    });
    await expect.poll(() => reports).toEqual([['next']]);
  });

  test('__UpdatePage has the arguments of updatePage, and once hears it one time', async ({ page }) => {
    const reports = await openCard(page, {
      main: `${HELPERS}
        globalThis.renderPage = () => {
          render();
          report('rendered');
        };
        globalThis.updatePage = (...values) => report('updatePage', ...values);
        engine.addEventListener('__UpdatePage', () => report('once'), { once: true });
        const listener = (event) => {
          report('event', ...event.data);
          if (event.data[0].last) engine.removeEventListener('__UpdatePage', listener);
        };
        engine.addEventListener('__UpdatePage', listener);`,
    });
    await expect.poll(() => reports).toEqual([['rendered']]);
    await updateData(page, { a: 1 });
    await expect.poll(() => reports).toHaveLength(3);
    await updateData(page, { last: true });
    await expect.poll(() => reports).toHaveLength(4);
    await updateData(page, { a: 3 });
    await expect.poll(() => reports).toHaveLength(5);
    expect(reports.slice(1).map(([name, data]) => [name, data])).toEqual([
      ['once', undefined],
      ['event', { a: 1 }],
      ['event', { last: true }],
      ['updatePage', { a: 3 }],
    ]);
    // The second argument is the options of the update in both calls.
    expect(reports[2]!.slice(2)).toEqual(reports[4]!.slice(2));
  });
});
