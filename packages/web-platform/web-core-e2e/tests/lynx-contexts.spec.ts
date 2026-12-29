// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The events the two scripts of a card send each other, with `lynx.getJSContext()`
// in the main-thread script and `lynx.getCoreContext()` in the background script,
// and the background script's own `lynx.getJSContext()`.
//
// The cases come from `web-core/tests/cross-thread-context.spec.ts` and
// `background-js-context.spec.ts`. The first tests run in both directions, since
// web-core has one implementation for both.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures.js';
import { openCard } from '../lynx-xml-card.js';

const PAGE = `
globalThis.renderPage = () => {
  __CreatePage('0', 0);
  __FlushElementTree();
};`;

/**
 * Show a card one of whose scripts runs `receive` and the other `send`, each with
 * `context`, its end of the channel. The background script starts after the
 * main-thread script has run, so it can send at once, and a main-thread script
 * that sends waits until the listeners are there.
 */
const openPair = (
  page: Page,
  from: 'main thread' | 'background',
  { receive, send }: { receive: string; send: string },
) =>
  openCard(
    page,
    from === 'background'
      ? {
        main: `const context = lynx.getJSContext();\n${receive}\n${PAGE}`,
        background: `const context = lynx.getCoreContext();\n${send}`,
      }
      : {
        main:
          `const context = lynx.getJSContext();\ncontext.addEventListener('ready', () => {\n${send}\n});\n${PAGE}`,
        background:
          `const context = lynx.getCoreContext();\n${receive}\ncontext.dispatchEvent({ type: 'ready', data: {} });`,
      },
  );

for (const from of ['main thread', 'background'] as const) {
  test.describe(`events from the ${from} to the other script`, () => {
    test('reach the listeners of their type, in order', async ({ page }) => {
      const reports = await openPair(page, from, {
        receive: `
          const removed = (event) => {
            report('removed', event.data);
            context.removeEventListener('mine', removed);
          };
          context.addEventListener('mine', (event) => report('one', event.type, event.data));
          context.addEventListener('mine', removed);
          context.addEventListener('other', (event) => report('other', event.data));
          context.addEventListener('late', () => {
            context.addEventListener('mine', (event) => report('added later', event.data));
          });`,
        send: `
          context.dispatchEvent({ type: 'mine', data: { hello: 'world' } });
          context.dispatchEvent({ type: 'mine', data: 2 });
          context.dispatchEvent({ type: 'unheard', data: 3 });
          context.dispatchEvent({ type: 'late', data: 4 });
          context.dispatchEvent({ type: 'mine', data: 5 });
          context.dispatchEvent({ type: 'other', data: 6 });`,
      });
      await expect.poll(() => reports).toEqual([
        ['one', 'mine', { hello: 'world' }],
        ['removed', { hello: 'world' }],
        ['one', 'mine', 2],
        ['one', 'mine', 5],
        ['added later', 5],
        ['other', 6],
      ]);
    });

    test('keep a falsy value and a list as their data', async ({ page }) => {
      const reports = await openPair(page, from, {
        receive:
          `context.addEventListener('mine', (event) => report(event.data));`,
        send: `
          for (const data of [0, '', false, [1, 2]]) context.dispatchEvent({ type: 'mine', data });`,
      });
      await expect.poll(() => reports).toEqual([[0], [''], [false], [[1, 2]]]);
    });

    test('have an empty object where the data is undefined or null', async ({ page }) => {
      const reports = await openPair(page, from, {
        receive: `
          context.addEventListener('mine', ({ data }) => report(data === undefined ? 'undefined' : data));`,
        send: `
          for (const data of [undefined, null]) context.dispatchEvent({ type: 'mine', data });`,
      });
      await expect.poll(() => reports).toEqual([[{}], [{}]]);
    });

    test('have an empty object where the sender gave no data', async ({ page }) => {
      const reports = await openPair(page, from, {
        receive: `
          context.addEventListener('mine', ({ data }) => report(data === undefined ? 'undefined' : data));`,
        send: `context.dispatchEvent({ type: 'mine' });`,
      });
      await expect.poll(() => reports).toEqual([[{}]]);
    });

    test('are not heard by the script that sends them', async ({ page }) => {
      const reports = await openPair(page, from, {
        receive: `context.addEventListener('mine', () => report('received'));`,
        send: `
          context.addEventListener('mine', () => report('heard by the sender'));
          context.dispatchEvent({ type: 'mine', data: 1 });
          context.dispatchEvent({ type: 'mine', data: 2 });`,
      });
      await expect.poll(() => reports).toEqual([['received'], ['received']]);
    });

    test('dispatchEvent answers 3, the code of an event canceled before its dispatch', async ({ page }) => {
      const reports = await openPair(page, from, {
        receive: '',
        send: `report(context.dispatchEvent({ type: 'mine', data: 1 }));`,
      });
      await expect.poll(() => reports).toEqual([[3]]);
    });

    test('postMessage sends nothing and says so on the console', async ({ page }) => {
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      const reports = await openPair(page, from, {
        receive: `
          for (const type of ['message', 'end']) context.addEventListener(type, ({ data }) => report(type, data));`,
        send: `
          context.postMessage({ a: 1 }, 'second');
          context.dispatchEvent({ type: 'end', data: 1 });`,
      });
      await expect.poll(() => reports).toEqual([['end', 1]]);
      await expect.poll(() =>
        errors.filter((text) => text.includes('postMessage not implemented'))
      ).toHaveLength(1);
    });
  });
}

test('the background script is given an Event', async ({ page }) => {
  const reports = await openPair(page, 'main thread', {
    receive:
      `context.addEventListener('mine', (event) => report(event instanceof Event));`,
    send: `context.dispatchEvent({ type: 'mine', data: 1 });`,
  });
  await expect.poll(() => reports).toEqual([[true]]);
});

test.describe('lynx.getJSContext() of the background script', () => {
  test('calls its listeners in the call, and no listener of another context', async ({ page }) => {
    const reports = await openCard(page, {
      main: `
        lynx.getJSContext().addEventListener('ping', () => report('main thread'));
        ${PAGE}`,
      background: `
        const local = lynx.getJSContext();
        const listener = (event) => {
          report(event.type, event.data, event.origin, event.currentTarget === local);
        };
        report(lynx.getJSContext() === local, local instanceof EventTarget);
        local.addEventListener('ping', listener);
        lynx.getCoreContext().addEventListener('ping', () => report('core context'));
        report('answer', local.dispatchEvent({ type: 'ping', data: { id: 7 } }));
        local.removeEventListener('ping', listener);
        local.dispatchEvent({ type: 'ping', data: { id: 8 } });
        report('end');`,
    });
    await expect.poll(() => reports).toEqual([
      [true, true],
      ['ping', { id: 7 }, 'JSContext', true],
      ['answer', 0],
      ['end'],
    ]);
  });

  test('postMessage calls onTriggerEvent before the listeners of message', async ({ page }) => {
    const reports = await openCard(page, {
      main: PAGE,
      background: `
        const local = lynx.getJSContext();
        local.onTriggerEvent = (event) => report('before', event.type);
        local.addEventListener('message', (event) => report(event.data));
        local.postMessage('hello');`,
    });
    await expect.poll(() => reports).toEqual([['before', 'message'], [
      'hello',
    ]]);
  });
});
