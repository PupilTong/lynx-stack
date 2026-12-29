// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// What a view does with the bytes of a card: a Lynx XML document is compiled in
// the browser whatever stands before its first tag, and bytes that are no card
// fail with a reason that names what is wrong with them.
//
// The cases come from the markup part of `web-core/tests/template-manager.spec.ts`.

import type { Page } from '@playwright/test';
import type { LynxFetchEvent } from '@lynx-js/web-core/client';

import { expect, test } from '../fixtures.js';
import {
  addView,
  BOX,
  collectLoadFailures,
  collectReports,
  lynxXML,
} from '../lynx-xml-card.js';

const CARD = lynxXML({
  markup: '<style>#target { background-color: green; }</style>',
  main: `${BOX}
    globalThis.renderPage = () => {
      box('target', __CreatePage('0', 0));
      __FlushElementTree();
      report('rendered');
    };`,
});

/** Show a view whose card is these bytes. */
const openBytes = async (page: Page, bytes: readonly number[]) => {
  const failures = await collectLoadFailures(page);
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate((bytes) => {
    document.addEventListener('fetch', (event) => {
      (event as LynxFetchEvent).respondWith(
        new Response(new Uint8Array(bytes)),
      );
    });
  }, bytes);
  await addView(page);
  return failures;
};
const openText = (page: Page, text: string) =>
  openBytes(page, [...new TextEncoder().encode(text)]);

test.describe('a Lynx XML card', () => {
  for (
    const [name, before] of [
      ['with a main-thread script alone', ''],
      [
        'after a byte order mark and many blank lines',
        '\ufeff\n \t\n \t\n \t\n \t\n \t\n \t\n',
      ],
    ] as const
  ) {
    test(`${name} is shown`, async ({ page }) => {
      const reports = collectReports(page);
      await openText(page, before + CARD);
      await expect(page.locator('#target'))
        .toHaveCSS('background-color', 'rgb(0, 128, 0)');
      await expect.poll(() => reports).toEqual([['rendered']]);
    });
  }

  test('that is not well formed fails with the message of the parser', async ({ page }) => {
    const failures = await openText(
      page,
      '<lynx engine-version="1">never closed',
    );
    await expect.poll(() => failures.map(({ message }) => message).join('\n'))
      .toMatch(/invalid TemplateBundle XML at offset \d+:/);
  });
});

test.describe('bytes that are no card', () => {
  const cases: [name: string, bytes: number[], reason: RegExp][] = [
    [
      'a bundle whose magic header is damaged',
      [0xac, 0x44, 0x52, 0x41, 0x57, 0x52, 0x4f, 0x46, 1, 0, 0, 0],
      /Invalid Magic Header.*ac 44 52 41 57 52 4f 46/s,
    ],
    [
      'a gzip file',
      [0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 3],
      /Invalid Magic Header.*1f 8b 08 00 00 00 00 00/s,
    ],
    [
      'three bytes',
      [0x3c, 0x61, 0x3e],
      /Unexpected end of stream\. Expected 8 bytes, got 3/,
    ],
    ['an empty body', [], /Empty stream/],
  ];
  for (const [name, bytes, reason] of cases) {
    test(`${name} fails with a reason`, async ({ page }) => {
      const failures = await openBytes(page, bytes);
      const messages = () => failures.map(({ message }) => message).join('\n');
      await expect.poll(messages).toMatch(reason);
      expect(messages()).not.toContain('TemplateBundle XML');
    });
  }
});
