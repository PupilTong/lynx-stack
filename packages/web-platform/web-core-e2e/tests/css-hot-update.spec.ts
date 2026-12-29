// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// `lynx.getDevtool().replaceStyleSheetByIdWithBase64` of the main-thread script,
// with which a build tool gives a shown card new styles.
//
// The case comes from `web-core/tests/hot-update-style-sheet.spec.ts`.

import { encodeLynxXML } from '@lynx-js/web-core/encode';

import { expect, test } from '../fixtures.js';
import { BOX, lynxXML, openCard } from '../lynx-xml-card.js';

const style = (color: string) =>
  `<style>.target { background-color: ${color}; }</style>`;

test('a bundle with another style sheet replaces that of the card', async ({ page }) => {
  const update = encodeLynxXML(lynxXML({ markup: style('blue'), main: '' }));
  if (!update.success) throw new Error(update.message);
  await openCard(page, {
    markup: style('red'),
    main: `${BOX}
      globalThis.renderPage = () => {
        const target = box('target', __CreatePage('0', 0));
        __SetClasses(target, 'target');
        __AddEventListener(target, 'tap', () => {
          lynx.getDevtool().replaceStyleSheetByIdWithBase64(0, '${
      Buffer.from(update.buffer).toString('base64')
    }', '__Card__');
        }, {});
        __FlushElementTree();
      };`,
  });
  const target = page.locator('#target');
  await expect(target).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await target.click();
  await expect(target).toHaveCSS('background-color', 'rgb(0, 0, 255)');
});
