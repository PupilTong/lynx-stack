// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `__AddEventListener` and `__RemoveEventListener` of a card's main-thread
// script: what a callback is given, which registrations are one, and the options
// `once`, `capture` and `passive`.
//
// The cases come from `web-core/tests/element-event-listener.spec.ts`. Each test
// taps a box and reads what the callbacks reported.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures.js';
import { BOX, openCard } from '../lynx-xml-card.js';

/** `hear(name)` makes a callback that reports `name`; `#end` reports `end`. */
const render = (body: string) =>
  `${BOX}
const hear = (name) => () => report(name);
globalThis.renderPage = () => {
  const page = __CreatePage('0', 0);
  const parent = box('parent', page);
  const child = box('child', parent);
  const other = box('other', page);
  ${body}
  __AddEventListener(box('end', page), 'tap', hear('end'), {});
  __FlushElementTree();
};`;

/**
 * Tap the elements in turn and then `#end`, and answer what was reported before
 * its `end`. A callback that is wrongly called is in the answer too.
 */
const tap = async (page: Page, reports: unknown[][], ...ids: string[]) => {
  reports.length = 0;
  for (const id of [...ids, 'end']) await page.locator(`#${id}`).click();
  await expect.poll(() => reports.at(-1)).toEqual(['end']);
  return reports.slice(0, -1).map(([name]) => name);
};

test.describe('__AddEventListener', () => {
  test('a callback is given the event with its target and its own current target', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const names = new Map([[child, 'child'], [parent, 'parent']]);
        const describe = (event) => report(
          event.type,
          names.get(event.target.elementRefptr),
          event.target.uid === __GetElementUniqueID(child),
          names.get(event.currentTarget.elementRefptr),
        );
        __AddEventListener(child, 'tap', describe, {});
        __AddEventListener(parent, 'tap', describe, {});
      `),
    });
    await page.locator('#child').click();
    await expect.poll(() => reports).toEqual([
      ['tap', 'child', true, 'child'],
      ['tap', 'child', true, 'parent'],
    ]);
  });

  test('removing takes one callback away and no other', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const [a, b, never] = [hear('a'), hear('b'), hear('never')];
        __AddEventListener(child, 'tap', a, {});
        __AddEventListener(child, 'tap', b, {});
        __RemoveEventListener(child, 'tap', never, {});
        __RemoveEventListener(other, 'tap', a, {});
        __AddEventListener(other, 'tap', () => __RemoveEventListener(child, 'tap', a, {}), {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual(['a', 'b']);
    expect(await tap(page, reports, 'other', 'child')).toEqual(['b']);
  });

  test('a callback added twice is called once and removed at once', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const a = hear('a');
        __AddEventListener(child, 'tap', a, {});
        __AddEventListener(child, 'tap', a, {});
        __AddEventListener(other, 'tap', () => __RemoveEventListener(child, 'tap', a, {}), {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual(['a']);
    expect(await tap(page, reports, 'other', 'child')).toEqual([]);
  });

  test('a listener hears its own element alone', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`__AddEventListener(child, 'tap', hear('a'), {});`),
    });
    expect(await tap(page, reports, 'other')).toEqual([]);
    expect(await tap(page, reports, 'child')).toEqual(['a']);
  });

  test('the name is taken in any case and the options can be left out', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const [upper, bare] = [hear('upper'), hear('bare')];
        __AddEventListener(child, 'TAP', upper, {});
        __AddEventListener(child, 'tap', bare);
        __AddEventListener(other, 'tap', () => {
          __RemoveEventListener(child, 'tap', upper, {});
          __RemoveEventListener(child, 'tap', bare);
        }, {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual(['upper', 'bare']);
    expect(await tap(page, reports, 'other', 'child')).toEqual([]);
  });

  test('a callback that is no function is ignored', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        __AddEventListener(child, 'tap', 'handlerName', {});
        __AddEventListener(child, 'tap', hear('a'), {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual(['a']);
  });

  test('once calls the callback one time, added once or twice', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const [single, twice, removed] = [hear('single'), hear('twice'), hear('removed')];
        __AddEventListener(child, 'tap', single, { once: true });
        __AddEventListener(child, 'tap', twice, { once: true });
        __AddEventListener(child, 'tap', twice, { once: true });
        __AddEventListener(child, 'tap', removed, { once: true });
        __RemoveEventListener(child, 'tap', removed, { once: true });
      `),
    });
    expect(await tap(page, reports, 'child', 'child')).toEqual([
      'single',
      'twice',
    ]);
  });

  test('once and a plain registration of one callback are one listener', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const [plainFirst, onceFirst] = [hear('plain first'), hear('once first')];
        __AddEventListener(child, 'tap', plainFirst, {});
        __AddEventListener(child, 'tap', plainFirst, { once: true });
        __AddEventListener(other, 'tap', onceFirst, { once: true });
        __AddEventListener(other, 'tap', onceFirst, {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual(['plain first']);
    expect(await tap(page, reports, 'other')).toEqual(['once first']);
  });

  test('a plain registration after one with once goes on hearing', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const a = hear('a');
        __AddEventListener(child, 'tap', a, { once: true });
        __AddEventListener(child, 'tap', a, {});
      `),
    });
    expect(await tap(page, reports, 'child', 'child')).toEqual(['a', 'a']);
  });

  test('once is counted for each event name', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const type = (event) => report(event.type);
        __AddEventListener(child, 'mousedown', type, { once: true });
        __AddEventListener(child, 'tap', type, { once: true });
      `),
    });
    expect(await tap(page, reports, 'child', 'child')).toEqual([
      'mousedown',
      'tap',
    ]);
  });

  test('capture listeners of an ancestor run first', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const both = hear('both');
        __AddEventListener(parent, 'tap', hear('bubble'), {});
        __AddEventListener(parent, 'tap', both, {});
        __AddEventListener(parent, 'tap', hear('capture'), { capture: true });
        __AddEventListener(parent, 'tap', both, { capture: true });
        __AddEventListener(child, 'tap', hear('child'), {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual([
      'capture',
      'both',
      'child',
      'bubble',
      'both',
    ]);
  });

  test('a capture listener is removed with capture', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const a = hear('a');
        __AddEventListener(child, 'tap', a, { capture: true });
        __RemoveEventListener(child, 'tap', a, {});
        __AddEventListener(other, 'tap', () => __RemoveEventListener(child, 'tap', a, { capture: true }), {});
      `),
    });
    expect(await tap(page, reports, 'child')).toEqual(['a']);
    expect(await tap(page, reports, 'other', 'child')).toEqual([]);
  });

  test('passive is accepted', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(
        `__AddEventListener(child, 'tap', hear('a'), { passive: true });`,
      ),
    });
    expect(await tap(page, reports, 'child')).toEqual(['a']);
  });
});
