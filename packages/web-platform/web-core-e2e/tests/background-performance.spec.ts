// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `lynx.performance` of the background script with `isProfiling`: traces and marks
// become User Timing entries of the Worker. The calls come after the entry has run,
// because lynx-core has a trace of its own open around it.
//
// The cases come from `web-core/tests/performance-apis.spec.ts`. The main-thread
// script is left out, since its profiling members do nothing in web-core-wasm.

import { expect, test } from '../fixtures.js';
import {
  addView,
  collectReports,
  EMPTY_PAGE,
  lynxXML,
  openCardInView,
  serveLynxXML,
} from '../lynx-xml-card.js';

test('traces are measures with their options, and marks are marks', async ({ page }) => {
  const reports = await openCardInView(page, {
    main: EMPTY_PAGE,
    background: `
      setTimeout(() => {
      const api = lynx.performance;
      const count = () => performance.getEntriesByType('measure').length;
      const before = count();
      api.profileEnd();
      report('unmatched end', count() - before);
      const outer = { flowId: api.profileFlowId(), args: { componentName: 'App' } };
      const mark = { flowId: api.profileFlowId() };
      report('flow', mark.flowId - outer.flowId);
      api.profileStart('test::outer', outer);
      api.profileMark('test::mark', mark);
      api.profileStart('test::inner');
      api.profileEnd();
      api.profileEnd();
      const [outerEntry, innerEntry, markEntry] = ['test::outer', 'test::inner', 'test::mark']
        .map((name) => performance.getEntriesByName(name));
      report('entries', ...[outerEntry, innerEntry, markEntry].map(([{ entryType }, ...rest]) => [entryType, rest.length]));
      report('outer is longer', outerEntry[0].duration >= innerEntry[0].duration);
      report('details', outerEntry[0].detail, markEntry[0].detail);
      report('other marks', performance.getEntriesByType('mark').filter(({ name }) => name.includes('test::') && name !== 'test::mark').length);
      }, 0);`,
  }, { properties: { isProfiling: true } });
  await expect.poll(() => reports).toEqual([
    ['unmatched end', 0],
    ['flow', 1],
    ['entries', ['measure', 0], ['measure', 0], ['mark', 0]],
    ['outer is longer', true],
    [
      'details',
      { flowId: expect.any(Number), args: { componentName: 'App' } },
      { flowId: expect.any(Number) },
    ],
    ['other marks', 0],
  ]);
});

test('two cards in one Worker record each by its own view, and none by default', async ({ page }) => {
  const reports = collectReports(page);
  await serveLynxXML(
    page,
    lynxXML({
      main: EMPTY_PAGE,
      background:
        `report(lynx.__globalProps.name, lynx.performance.isProfileRecording());`,
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  for (const id of ['profiled', 'plain']) {
    await addView(page, {
      id,
      attributes: { 'lynx-group-id': '1' },
      properties: {
        globalProps: { name: id },
        ...(id === 'profiled' ? { isProfiling: true } : {}),
      },
    });
  }
  await expect.poll(() => reports.toSorted()).toEqual([
    ['plain', false],
    ['profiled', true],
  ]);
});
