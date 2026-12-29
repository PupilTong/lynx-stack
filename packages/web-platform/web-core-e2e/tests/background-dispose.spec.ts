// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The end of a card in the background script: the listeners of `__DestroyLifetime`
// on `lynx.getNative()`, the lifetime hook of a framework, and what the Worker keeps
// for the other cards of the group.
//
// The cases come from `web-core/tests/register-dispose-handler.spec.ts`. The card
// under test is in one group with a second one, which keeps the Worker running.

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures.js';
import {
  addView,
  collectReports,
  EMPTY_PAGE,
  lynxXML,
  serveLynxXML,
} from '../lynx-xml-card.js';

/** Show `first` and `second`, remove `first`, and answer what is reported then. */
const removeFirst = async (page: Page, background: string) => {
  const reports = collectReports(page);
  await serveLynxXML(
    page,
    lynxXML({
      main: EMPTY_PAGE,
      background: `
        const { name } = lynx.__globalProps;
        const { tt } = lynxCoreInject;
        const native = lynx.getNative();
        const { destroy } = tt;
        tt.destroy = function () {
          report(name, 'destroyed', 'napiLoaderOnRT' + id in globalThis);
          destroy.call(this);
          queueMicrotask(() => report(
            'loaders',
            'napiLoaderOnRT' + id in globalThis,
            Object.keys(globalThis).filter((key) => key.startsWith('napiLoaderOnRT')).length,
          ));
        };
        const { id } = lynx.getNativeApp();
        ${background}
        report(name, 'ready');`,
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  for (const id of ['first', 'second']) {
    await addView(page, {
      id,
      attributes: { 'lynx-group-id': '1' },
      properties: { globalProps: { name: id } },
    });
  }
  await expect.poll(() => reports).toHaveLength(2);
  reports.length = 0;
  await page.locator('#first').evaluate((view) => view.remove());
  return reports;
};

const DESTROYED = [['first', 'destroyed', true], ['loaders', false, 1]];

test('a card hears __DestroyLifetime, then its hook runs, then it is destroyed', async ({ page }) => {
  const reports = await removeFirst(
    page,
    `const removed = () => report(name, 'removed');
      native.addEventListener('__DestroyLifetime', (event) => {
        report(name, event.type, typeof event.data, lynx.getNativeApp().id === id);
      });
      native.addEventListener('__DestroyLifetime', removed);
      native.removeEventListener('__DestroyLifetime', removed);
      tt.callDestroyLifetimeFun = () => report(name, 'hook');`,
  );
  await expect.poll(() => reports).toEqual([
    ['first', '__DestroyLifetime', 'undefined', true],
    ['first', 'hook'],
    ...DESTROYED,
  ]);
});

test('lynx.getNative() is one object, and not the core context', async ({ page }) => {
  const reports = await removeFirst(
    page,
    `native.addEventListener('__DestroyLifetime', () => {
        report(lynx.getNative() === native, native === lynx.getCoreContext());
      });`,
  );
  await expect.poll(() => reports).toEqual([[true, false], ...DESTROYED]);
});

const FAILURES = {
  'a listener that throws': `
    native.addEventListener('__DestroyLifetime', () => { throw new Error('failure'); });
    native.addEventListener('__DestroyLifetime', () => report(name, 'next listener'));
    tt.callDestroyLifetimeFun = () => report(name, 'hook');`,
  'a hook that throws': `
    native.addEventListener('__DestroyLifetime', () => report(name, 'next listener'));
    tt.callDestroyLifetimeFun = () => {
      report(name, 'hook');
      throw new Error('failure');
    };`,
};
for (const [name, background] of Object.entries(FAILURES)) {
  test(`${name} is on the console, and the card is destroyed`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const reports = await removeFirst(page, background);
    await expect.poll(() => reports).toEqual([
      ['first', 'next listener'],
      ['first', 'hook'],
      ...DESTROYED,
    ]);
    await expect.poll(() => errors.filter((text) => text.includes('failure')))
      .toHaveLength(1);
  });
}
