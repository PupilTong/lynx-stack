// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `lynx.createIntersectionObserver` of the background script: the entries of the
// view and of an element as the root, `observeAll`, the filter of `initialRatio` and
// `thresholds`, and `disconnect`.
//
// The cases come from `web-core/tests/intersection-observer-service.spec.ts`.

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures.js';
import { openCardInView } from '../lynx-xml-card.js';

/**
 * A root of 200 by 100 pixels 10 pixels below the top of the view, with a target
 * of 100 by 100 pixels in it whose top starts at `top`, and below it a small element
 * with the same id. The background script can put the target elsewhere with
 * `move(top)`, and has its unique id.
 */
const open = (page: Page, top: number, background: string) =>
  openCardInView(page, {
    main: `
      globalThis.renderPage = () => {
        const page = __CreatePage('0', 0);
        __SetInlineStyles(page, 'width: 300px; height: 300px;');
        const add = (parent, id, style) => {
          const view = __CreateView(0);
          __SetID(view, id);
          __SetInlineStyles(view, 'position: absolute;' + style);
          __AppendElement(parent, view);
          return view;
        };
        const root = add(page, 'area', 'left: 20px; top: 10px; width: 200px; height: 100px; overflow: hidden;');
        const style = (top) => 'left: 0px; width: 100px; height: 100px; top: ' + top + 'px;';
        const target = add(root, 'target', style(${top}));
        add(page, 'target', 'left: 0px; top: 200px; width: 10px; height: 10px;');
        const context = lynx.getJSContext();
        context.addEventListener('move', ({ data }) => {
          __SetInlineStyles(target, 'position: absolute;' + style(data.top));
          __FlushElementTree();
        });
        context.addEventListener('ready', () => {
          context.dispatchEvent({ type: 'uid', data: { uid: __GetElementUniqueID(target) } });
        });
        __FlushElementTree();
      };`,
    background: `
      const context = lynx.getCoreContext();
      const move = (top) => context.dispatchEvent({ type: 'move', data: { top } });
      const create = (options) => lynx.createIntersectionObserver({ componentId: '' }, options);
      context.addEventListener('uid', ({ data: { uid } }) => {
        ${background}
      });
      context.dispatchEvent({ type: 'ready', data: {} });`,
  }, {
    attributes: { style: 'width: 300px; height: 300px; margin: 30px;' },
  });

test('an entry has the rectangles relative to the view, and the id of the target', async ({ page }) => {
  const reports = await open(
    page,
    50,
    `create({ thresholds: [0.5, 0, 0.5], initialRatio: 0 })
      .relativeToViewport({ top: 0, right: 0, bottom: 0, left: 0 })
      .observe('#target', (entry) => report(entry));`,
  );
  const rect = { left: 20, top: 60, right: 120 };
  await expect.poll(() => reports).toEqual([[{
    boundingClientRect: { ...rect, bottom: 160 },
    intersectionRect: { ...rect, bottom: 110 },
    relativeRect: { left: 0, top: 0, right: 300, bottom: 300 },
    intersectionRatio: 0.5,
    isIntersecting: true,
    observerId: 'target',
    time: 0,
  }]]);
});

test('an element can be the root, and a target can be named by its unique id', async ({ page }) => {
  const reports = await open(
    page,
    50,
    `create({}).relativeTo('#area').observe(String(uid), (entry) => {
      report(entry.observerId, entry.intersectionRatio, entry.relativeRect);
    });`,
  );
  await expect.poll(() => reports).toEqual([
    ['target', 0.5, { left: 20, top: 10, right: 220, bottom: 110 }],
  ]);
});

test('observeAll observes every match, and without it the first alone', async ({ page }) => {
  const reports = await open(
    page,
    0,
    `for (const observeAll of [false, true]) {
      create({ initialRatio: -1, observeAll }).relativeToViewport()
        .observe('#target', ({ boundingClientRect }) => report(observeAll, boundingClientRect.top));
    }`,
  );
  await expect.poll(() => reports.map(String).toSorted()).toEqual([
    'false,10',
    'true,10',
    'true,200',
  ]);
});

test('an entry comes where the ratio crosses a threshold from initialRatio', async ({ page }) => {
  const reports = await open(
    page,
    50,
    `const observe = (name, options, next) => {
        create(options).relativeTo('#area').observe('#target', (entry) => {
          report(name, entry.isIntersecting, Math.round(entry.intersectionRatio * 100));
          next(entry);
        });
      };
      observe('filtered', { thresholds: [0.5], initialRatio: 0.75 }, ({ isIntersecting }) => {
        if (isIntersecting) move(500);
      });
      observe('first', { thresholds: [0], initialRatio: -1 }, ({ isIntersecting }) => {
        if (isIntersecting) move(40);
      });`,
  );
  await expect.poll(() => reports.filter(([name]) => name === 'filtered'))
    .toEqual([['filtered', true, 60], ['filtered', false, 0]]);
  expect(reports[0]).toEqual(['first', true, 50]);
});

test('disconnect ends one observer and leaves the others', async ({ page }) => {
  const reports = await open(
    page,
    50,
    `let left = 2;
      const observe = (name) => {
        const observer = create({ initialRatio: -1 }).relativeTo('#area');
        observer.observe('#target', ({ isIntersecting }) => {
          report(name, isIntersecting);
          if (--left === 0) {
            first.disconnect();
            move(500);
          }
        });
        return observer;
      };
      const first = observe('first');
      observe('second');`,
  );
  await expect.poll(() => reports.slice(2)).toEqual([['second', false]]);
  expect(reports.slice(0, 2).toSorted()).toEqual([['first', true], [
    'second',
    true,
  ]]);
});
