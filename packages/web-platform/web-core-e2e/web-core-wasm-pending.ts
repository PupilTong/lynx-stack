// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The tests of the project `web-core-wasm` that cannot pass yet, by reason.
// `fixtures.ts` reads the list. A test is taken off it when it can pass; the test
// is not edited for it. A key that names no test, or that is listed twice, fails
// `tests/web-core-wasm-pending.spec.ts`.
//
// The reasons:
//
// - `expected image not committed`: the test passes without its images. One of
//   them is listed in `accepted-differences.ts`, and the image of this runtime
//   is written on Linux and not committed yet. On CI the test runs, writes the
//   missing images and is expected to fail; once they are committed it passes,
//   which fails the run until the test is taken off the list. Elsewhere it is
//   skipped.
// - `not ruled`: this runtime differs from web-core, and it is not decided which
//   of the two is right. The second string says what differs. It is skipped.

export interface Pending {
  reason:
    | 'expected image not committed'
    | 'not ruled';
  observed?: string;
}

/** The key of a test: its file, its describe titles and its title. */
export const pendingKey = (titlePath: readonly string[]): string =>
  titlePath.join(' › ').replace(/^tests\//, '');

const EXPECTED_IMAGE_NOT_COMMITTED: readonly string[] = [
  'reactlynx.spec.ts › reactlynx3 tests › CSS inheritance › config-css-inheritance-default',
  'reactlynx.spec.ts › reactlynx3 tests › CSS inheritance › config-css-inheritance-false',
  'reactlynx.spec.ts › reactlynx3 tests › CSS inheritance › config-css-inheritance-true',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-dynamic-text-style-update',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-linear-gradient-color',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-maxlength',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-maxline',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-maxline-with-setData',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-tail-color-convert',
  'reactlynx.spec.ts › reactlynx3 tests › elements › text › basic-element-text-word-break',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-overlay-ng › basic-element-x-overlay-ng-counter-test2-could-show-all',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-overlay-ng › basic-element-x-overlay-ng-playground-test-1',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-overlay-ng › basic-element-x-overlay-ng-playground-test-2',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-overlay-ng › basic-element-x-overlay-ng-playground-test-4-has-backdrop',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-refresh-view › basic-element-x-refresh-view-demo',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-circular-carousel',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-circular-coverflow',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-circular-flat-coverflow',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-current',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-method-scroll-to',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-mode-carry',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-mode-coverflow',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-page-margin',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-swiper-dynamic',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-swiper › basic-element-x-swiper-vertical',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-textarea › basic-element-x-textarea-maxlength',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-textarea › basic-element-x-textarea-placeholder-font-size',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-viewpager-ng › basic-element-x-viewpager-ng-exposure',
  'reactlynx.spec.ts › reactlynx3 tests › elements › x-viewpager-ng › basic-element-x-viewpager-ng-select-index',
  'reactlynx.spec.ts › reactlynx3 tests › flex layout › basic-flex-column-container-main-axis-justify-content-start-end-with-direction-rtl',
  'reactlynx.spec.ts › reactlynx3 tests › flex layout › basic-flex-row-container-main-axis-justify-content-start-end-with-direction-rtl',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-column-container-items-layout-gravity',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-column-container-main-axis-graverty-center',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-column-container-main-axis-graverty-start-end-with-direction-rtl',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-column-container-main-axis-graverty-top-bottom-with-direction-rtl',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-column-cross-gravity',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-graverty-space-between',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-row-container-items-layout-gravity',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-row-container-main-axis-graverty-center',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-row-container-main-axis-graverty-right-left-with-direction-rtl',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-row-container-main-axis-graverty-start-end-with-direction-rtl',
  'reactlynx.spec.ts › reactlynx3 tests › linear layout › basic-linear-row-cross-gravity',
];

const NOT_RULED: readonly (readonly [key: string, observed: string])[] = [
  [
    'element-event-listener.spec.ts › __AddEventListener › a plain registration after one with once goes on hearing',
    'A second `__AddEventListener` of the same callback is ignored here, so the listener stays one with `once`; in web-core the plain one takes its place.',
  ],
  [
    'element-papi-events.spec.ts › Element PAPI: __AddEvent › a worklet that throws stops neither the next handler nor the Element PAPIs',
    'A worklet that throws ends the dispatch here, so the handler of the parent does not run; web-core goes on with it.',
  ],
  [
    'element-papi-events.spec.ts › Element PAPI: __AddEvent › __GetEvents lists the handlers of an element',
    'An entry has the members `type`, `name` and `function` here, and `event_type`, `event_name` and `event_handler` in web-core.',
  ],
  [
    'element-papi-nodes.spec.ts › Element PAPI: elements › __SetDataset replaces the dataset an element has',
    'A second `__SetDataset` adds its keys to the dataset here; web-core replaces the dataset.',
  ],
  [
    'element-papi-nodes.spec.ts › Element PAPI: elements › __GetDataByKey answers one entry of the dataset',
    'There is no `__GetDataByKey` here, so the call is a `ReferenceError`.',
  ],
  [
    'element-papi-styles.spec.ts › Element PAPI: inline styles › the style attribute has the units of the browser, with transformVW and transformVH too',
    'The attribute `style` is read as `__SetInlineStyles` is here, so `rpx` applies and `vw` and `vh` are of the view; web-core gives the browser the text as it is.',
  ],
  [
    'lynx-contexts.spec.ts › events from the main thread to the other script › have an empty object where the sender gave no data',
    '`dispatchEvent` of the main-thread script throws a `TypeError` here for an event without `data`; web-core sends an empty object.',
  ],
  [
    'lynx-contexts.spec.ts › events from the main thread to the other script › dispatchEvent answers 3, the code of an event canceled before its dispatch',
    '`dispatchEvent` of the main-thread script answers 0 here and 3 in web-core.',
  ],
  [
    'lynx-contexts.spec.ts › events from the main thread to the other script › postMessage sends nothing and says so on the console',
    '`postMessage` of the main-thread script sends an event of the type `message` here; web-core sends nothing and logs an error.',
  ],
  [
    'lynx-contexts.spec.ts › events from the background to the other script › have an empty object where the data is undefined or null',
    'The main-thread script gets `undefined` and `null` as they were sent here; web-core gives it an empty object.',
  ],
  [
    'lynx-contexts.spec.ts › events from the background to the other script › have an empty object where the sender gave no data',
    'The main-thread script gets `undefined` here; web-core gives it an empty object.',
  ],
  [
    'lynx-engine-context.spec.ts › lynx.getEngine() › has no dispatchEvent',
    '`lynx.getEngine()` is an event target with a `dispatchEvent` here; web-core gives the card the two listener methods alone.',
  ],
  [
    'lynx-engine-context.spec.ts › lynx.getEngine() › the event of __RenderPage has its origin, and the data alone in a list',
    'The event has no `origin` here, and its list has the options `{ preLoadTemplate: false }` after the data.',
  ],
  [
    'reactlynx.spec.ts › reactlynx3 tests › apis › api-SelectorQuery',
    'The tag selector `text` finds the element here and not in web-core, so 5295 pixels of the image differ.',
  ],
];

/** Every entry as it is listed, so that a key listed twice is here twice. */
export const PENDING_ENTRIES: readonly (readonly [string, Pending])[] = [
  ...EXPECTED_IMAGE_NOT_COMMITTED.map((key) =>
    [key, { reason: 'expected image not committed' }] as const
  ),
  ...NOT_RULED.map(([key, observed]) =>
    [key, { reason: 'not ruled', observed }] as const
  ),
];

export const WEB_CORE_WASM_PENDING: ReadonlyMap<string, Pending> = new Map(
  PENDING_ENTRIES,
);
