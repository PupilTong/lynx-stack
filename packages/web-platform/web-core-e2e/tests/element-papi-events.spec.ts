// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Handlers a card files with `__AddEvent`: a string names a handler of the
// background script, an object is a worklet the main-thread script's `runWorklet`
// gets.
//
// The cases come from the event tests of `web-core/tests/element-apis.spec.ts` and
// from `event-dispatch-reentrancy.spec.ts`. A card without a framework hears the
// string handlers in `tt.publishEvent`, which it replaces.

import { expect, test } from '../fixtures.js';
import { BOX, openCard, openCardInView } from '../lynx-xml-card.js';

const BACKGROUND = `
lynxCoreInject.tt.publishEvent = (name, event) => report('background', name, event.type);
lynxCoreInject.tt.publicComponentEvent = (component, name) => report('component', component, name);
`;

/** A card whose worklets are functions, reported by their name as they run. */
const render = (body: string) =>
  `${BOX}
globalThis.runWorklet = ({ name, run }, [event]) => {
  report('worklet', name, event.type);
  if (run) run(event);
};
const worklet = (name, run) => ({ type: 'worklet', value: { name, run } });
globalThis.renderPage = () => {
  const page = __CreatePage('0', 0);
  ${body}
  __FlushElementTree();
};`;

test.describe('Element PAPI: __AddEvent', () => {
  for (const type of ['bindEvent', 'global-bindEvent']) {
    test(`a string handler of ${type} is published to the background script`, async ({ page }) => {
      const reports = await openCard(page, {
        main: render(
          `__AddEvent(box('target', page), '${type}', 'tap', 'handler');`,
        ),
        background: BACKGROUND,
      });
      await page.locator('#target').click();
      await expect.poll(() => reports).toEqual([
        ['background', 'handler', 'tap'],
      ]);
    });
  }

  test('the name of an event is taken in any case', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(
        `__AddEvent(box('target', page), 'bindEvent', 'Tap', 'handler');`,
      ),
      background: BACKGROUND,
    });
    await page.locator('#target').click();
    await expect.poll(() => reports).toEqual([
      ['background', 'handler', 'tap'],
    ]);
  });

  test('an event that does not bubble is not heard by the parent', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const parent = box('parent', page);
        const child = box('child', parent);
        __AddEvent(parent, 'bindEvent', 'tap', 'on parent');
        __AddEvent(child, 'bindEvent', 'tap', 'on child');
      `),
      background: BACKGROUND,
    });
    await page.locator('#child').dispatchEvent('click', { bubbles: false });
    await expect.poll(() => reports).toEqual([
      ['background', 'on child', 'tap'],
    ]);
    await page.locator('#child').click();
    await expect.poll(() => reports).toEqual([
      ['background', 'on child', 'tap'],
      ['background', 'on child', 'tap'],
      ['background', 'on parent', 'tap'],
    ]);
  });

  test('a worklet that throws stops neither the next handler nor the Element PAPIs', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const parent = box('parent', page);
        const child = box('child', parent);
        __AddEvent(child, 'bindEvent', 'tap', worklet('throws', () => { throw new TypeError('worklet failed'); }));
        __AddEvent(parent, 'bindEvent', 'tap', worklet('next'));
        __AddEventListener(box('last', page), 'tap', () => report(__GetTag(__CreateView(0))), {});
      `),
    });
    await page.locator('#child').click();
    await page.locator('#last').click();
    await expect.poll(() => reports).toEqual([
      ['worklet', 'throws', 'tap'],
      ['worklet', 'next', 'tap'],
      ['view'],
    ]);
  });

  test('an event that cannot be sent to the background script does not stop the later ones', async ({ page }) => {
    const reports = await openCardInView(page, {
      main: render(`
        const target = box('target', page);
        __AddDataset(target, 'local', () => {});
        __AddEvent(target, 'bindEvent', 'tap', 'not sent');
        const other = box('other', page);
        __AddEvent(other, 'bindEvent', 'tap', 'sent');
        __AddEventListener(box('last', page), 'tap', () => report(__GetTag(__CreateView(0))), {});
      `),
      background: BACKGROUND,
    }, { attributes: { style: 'height: 200px;' } });
    await page.locator('#target').click();
    await page.locator('#other').click();
    await expect.poll(() => reports).toEqual([['background', 'sent', 'tap']]);
    await page.locator('#last').click();
    await expect.poll(() => reports).toEqual([
      ['background', 'sent', 'tap'],
      ['view'],
    ]);
  });

  for (const type of ['bindEvent', 'global-bindEvent']) {
    test(`a null handler takes the handlers of ${type} away`, async ({ page }) => {
      const reports = await openCard(page, {
        main: render(`
          const target = box('target', page);
          const owner = '${type}' === 'bindEvent' ? target : box('watcher', page);
          __AddEvent(owner, '${type}', 'tap', 'handler');
          __AddEvent(owner, '${type}', 'tap', worklet('own'));
          __AddEventListener(box('remove', page), 'mousedown', () => {
            __AddEvent(owner, '${type}', 'tap', null);
            report('removed');
          }, {});
          __AddEvent(box('last', page), 'bindEvent', 'tap', 'last');
        `),
        background: BACKGROUND,
      });
      const sorted = () => reports.map(String).toSorted();
      await page.locator('#target').click();
      await expect.poll(sorted).toEqual([
        'background,handler,tap',
        'worklet,own,tap',
      ]);
      reports.length = 0;
      await page.locator('#remove').click();
      await expect.poll(sorted).toEqual(['removed']);
      await page.locator('#target').click();
      await page.locator('#last').click();
      await expect.poll(sorted).toEqual(['background,last,tap', 'removed']);
    });
  }

  test('__GetEvents lists the handlers of an element', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const list = (element) => __GetEvents(element)
          .map((event) => [event.event_type, event.event_name]);
        const target = box('target', page);
        __AddEvent(target, 'bindevent', 'input', worklet('input'));
        __AddEvent(target, 'global-bindevent', 'tap', 'global');
        report(list(target));
        __AddEvent(target, 'bindevent', 'input', null);
        report(list(target));
      `),
    });
    await expect.poll(() => reports).toEqual([
      [[['bindevent', 'input'], ['global-bindevent', 'tap']]],
      [[['global-bindevent', 'tap']]],
    ]);
  });

  test('__FlushElementTree in a worklet does not end the dispatch', async ({ page }) => {
    const reports = await openCard(page, {
      main: render(`
        const parent = box('parent', page);
        const child = box('child', parent);
        __AddEvent(child, 'bindEvent', 'tap', worklet('child', () => {
          __AddInlineStyle(child, 'background-color', 'rgb(1, 2, 3)');
          __FlushElementTree(child);
          report('flushed');
        }));
        __AddEvent(parent, 'bindEvent', 'tap', worklet('parent'));
      `),
    });
    await page.locator('#child').click();
    await expect(page.locator('#child')).toHaveCSS(
      'background-color',
      'rgb(1, 2, 3)',
    );
    await expect.poll(() => reports).toEqual([
      ['worklet', 'child', 'tap'],
      ['flushed'],
      ['worklet', 'parent', 'tap'],
    ]);
  });
});
