// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Scroll-driven animations of a card in a real Chrome: the engine gives them
// to the browser (`src/engine/animation.rs`), which samples them in the frame
// that draws the offset.
//
//   pnpm turbo build --filter @lynx-js/web-core-wasm
//   node scripts/progress-animations-check.ts [--chrome <path>]
//
// The card is `web-core-wasm-progress`, opened twice: as it is, and with
// `ScrollTimeline` and `ViewTimeline` taken from the page, where the engine
// computes every value. The second is what the first is compared with, so the
// expected values are the engine's.
//
// At rest: the values of both at the same offsets, for the items of a
// `coverflow` swiper; of a circular one, over more than a period, whose items
// `ts/scroll/circular.ts` moves by a margin; for an item with a snap sibling
// (`ts/scroll/snap-areas.ts`), a sticky one (`ts/scroll/sticky.ts`) and one on
// a `scroll()` timeline. An element with an animation on the clock too has
// both in the browser, and both in the engine where the timelines are missing.
//
// In motion: every frame of a smooth programmatic scroll is read in the task
// after it was drawn, and each value is compared with the value at rest for
// the offset of that same frame, for the items in the scrollport. The lag of
// a run is, over its moving frames, how many frames ago the scroller stood
// where the values belong.
//
// An item of the circular swiper that goes to its other copy keeps the value
// of the old one for a frame: it moves in the frame's `scroll` event, after
// the browser sampled the timelines. Both places are outside the scrollport
// unless the period is shorter than the port and an item.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  check,
  evaluate,
  lynxViewTag,
  runCheckPage,
  same,
  waitFor,
} from './chrome-check.ts';

const CARD = 'web-core-wasm-progress';
const bundle = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  `../../web-core-wasm-fixtures/dist/${CARD}/${CARD}.web-${CARD}.bundle`,
);
if (!existsSync(bundle)) {
  throw new Error(
    'the card is missing: run `pnpm turbo build --filter @lynx-js/web-core-wasm-fixtures` first',
  );
}

/** Stylo solves a Bezier easing to 1/200 of its input, which turns an item by up to half a degree. */
const NEAR = 0.01;
const NEAR_PX = 0.6;

type Value = [opacity: string, transform: string];

interface Frame {
  offset: number;
  values: Value[];
  /** Which of them stood in the scrollport. */
  seen: boolean[];
}

const pageScript = String.raw`
import '/dist/client/index.js'
const { ScrollTimeline, ViewTimeline } = window
window.errors = []
window.openCard = (capable) => {
  document.querySelector('${lynxViewTag}')?.remove()
  if (capable) Object.assign(window, { ScrollTimeline, ViewTimeline })
  else { delete window.ScrollTimeline; delete window.ViewTimeline }
  const view = document.createElement('${lynxViewTag}')
  view.addEventListener('error', (event) => errors.push(String(event.detail?.error?.stack ?? event.detail?.error)))
  view.url = '/card.web.bundle'
  document.body.append(view)
}
const root = () => document.querySelector('${lynxViewTag}').shadowRoot
window.shown = () => root()?.querySelector('#ticking') != null && itemsOf('circle').length === 5
const scrolls = (element) => ['scroll', 'auto'].some((value) => getComputedStyle(element).overflowX === value || getComputedStyle(element).overflowY === value)
window.scrollerOf = (id) => { const host = root().querySelector('#' + id); return [host, ...host.querySelectorAll('*')].find(scrolls) }
window.itemsOf = (id) => {
  const host = root()?.querySelector('#' + id)
  return host == null ? [] : [...scrollerOf(id).children].filter((element) => !['l-snap', 'l-extent'].some((name) => element.hasAttribute(name)) && element.style.visibility !== 'hidden')
}
window.elementsOf = (what) => what === 'cover' || what === 'circle' ? itemsOf(what) : [root().querySelector('#' + what)]
const side = (scroller) => scroller.scrollWidth > scroller.clientWidth ? 'left' : 'top'
const at = (scroller) => side(scroller) === 'left' ? scroller.scrollLeft : scroller.scrollTop
const read = (elements) => elements.map((element) => { const style = getComputedStyle(element); return [style.opacity, style.transform] })
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
const { port1, port2 } = new MessageChannel()
port1.start()
const drawn = () => new Promise((resolve) => requestAnimationFrame(() => { port1.addEventListener('message', resolve, { once: true }); port2.postMessage(0) }))
window.offsetOf = (id) => at(scrollerOf(id))
window.rest = async (id, what, offset) => {
  const scroller = scrollerOf(id), elements = elementsOf(what)
  scroller.style.scrollSnapType = 'none'
  scroller.scrollTo({ [side(scroller)]: offset, behavior: 'instant' })
  let before = '', still = 0
  for (let frames = 0; frames < 120 && still < 8; frames += 1) {
    await frame()
    const now = JSON.stringify(read(elements))
    still = now === before ? still + 1 : 0
    before = now
  }
  return JSON.parse(before)
}
window.record = async (id, what, to) => {
  const scroller = scrollerOf(id), elements = elementsOf(what), frames = []
  scroller.style.scrollSnapType = 'none'
  scroller.scrollTo({ [side(scroller)]: to, behavior: 'smooth' })
  for (let still = 0; still < 10 && frames.length < 300;) {
    await drawn()
    const offset = at(scroller)
    still = frames.length > 5 && frames.at(-1).offset === offset ? still + 1 : 0
    const seen = elements.map((element) => element.offsetLeft < offset + scroller.clientWidth && element.offsetLeft + element.offsetWidth > offset)
    frames.push({ offset, values: read(elements), seen })
  }
  return frames
}
window.ready = true
`;

const page = `<!doctype html>
<html><head><meta charset="utf-8">
<style>body { margin: 0 } ${lynxViewTag} { position: absolute; left: 0; top: 0; width: 400px; height: 500px }</style>
</head>
<body><script type="module">${pageScript}</script></body></html>`;

function numbers(transform: string): number[] {
  const matrix = /^matrix(3d)?\((.*)\)$/.exec(transform);
  const values = matrix?.[2]!.split(',').map(Number) ?? [1, 0, 0, 1, 0, 0];
  if (matrix?.[1] !== undefined) return values;
  const [a, b, c, d, e, f] = values as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1];
}

/** How far apart two values are, in units of what is allowed. */
function apart(left: Value, right: Value): number {
  const opacity = Math.abs(Number(left[0]) - Number(right[0])) / NEAR;
  const [a, b] = [numbers(left[1]), numbers(right[1])];
  return Math.max(
    opacity,
    ...a.map((value, index) =>
      Math.abs(value - b[index]!) / (index >= 12 ? NEAR_PX : NEAR)
    ),
  );
}

const equal = (left: Value[], right: Value[], seen?: boolean[]): boolean =>
  left.length === right.length
  && left.every((value, index) =>
    seen?.[index] === false || apart(value, right[index]!) <= 1
  );

async function open(capable: boolean): Promise<void> {
  await evaluate(`openCard(${String(capable)})`);
  await waitFor(
    `shown()`,
    `the card, ${capable ? 'with' : 'without'} progress timelines`,
  );
}

const REST: [id: string, what: string, offsets: number[]][] = [
  ['cover', 'cover', [0, 75, 150, 211, 300, 640, 900, 1200]],
  ['circle', 'circle', [0, 40, 150, 301, 740, 1120, 1340, 1499, 1700]],
  ['list', 'turn', [0, 37, 100, 150, 179, 260]],
  ['list', 'stick', [0, 60, 150, 170, 230, 300, 380, 420]],
  ['list', 'reveal', [0, 90, 200, 420]],
];

const key = (what: string, offset: number): string =>
  `${what} at ${String(offset)}`;

async function rest(): Promise<Map<string, Value[]>> {
  const values = new Map<string, Value[]>();
  for (const [id, what, offsets] of REST) {
    // The first copy of a circular scroller, where the engine's offset is 0.
    const origin = await evaluate<number>(
      `${JSON.stringify(id)} === 'circle' ? offsetOf('circle') : 0`,
    );
    for (const offset of offsets) {
      values.set(
        key(what, offset),
        await evaluate(
          `rest(${JSON.stringify(id)}, ${JSON.stringify(what)}, ${
            String(origin + offset)
          })`,
        ),
      );
    }
    await evaluate(
      `rest(${JSON.stringify(id)}, ${JSON.stringify(what)}, ${String(origin)})`,
    );
  }
  return values;
}

interface Lag {
  moving: number;
  late: number;
  worst: number;
}

/** The lag, in frames, of the values of a smooth scroll of `id`. */
async function lag(id: string, distance: number): Promise<Lag> {
  const name = JSON.stringify(id);
  const from = await evaluate<number>(`offsetOf(${name})`);
  const frames = await evaluate<Frame[]>(
    `record(${name}, ${name}, ${String(from + distance)})`,
  );
  const belongs = new Map<number, Value[]>();
  for (const { offset } of frames) {
    if (!belongs.has(offset)) {
      belongs.set(
        offset,
        await evaluate(`rest(${name}, ${name}, ${String(offset)})`),
      );
    }
  }
  let [moving, late, worst] = [0, 0, 0];
  frames.forEach(({ offset, values, seen }, index) => {
    if (index === 0 || offset === frames[index - 1]!.offset) return;
    moving += 1;
    if (equal(values, belongs.get(offset)!, seen)) return;
    late += 1;
    let behind = 1;
    while (
      behind < index
      && !equal(values, belongs.get(frames[index - behind]!.offset)!, seen)
    ) behind += 1;
    worst = Math.max(worst, behind);
  });
  await evaluate(`rest(${name}, ${name}, ${String(from)})`);
  return { moving, late, worst };
}

const animated = (what: string): Promise<number[]> =>
  evaluate(
    `elementsOf(${
      JSON.stringify(what)
    }).map((element) => element.getAnimations().length)`,
  );

await runCheckPage({
  name: 'progress animations check',
  needs: [
    'client/index.js',
    'engine-realm/index.js',
    'background/index.js',
    'engine/web_core_wasm.js',
    'engine/web_core_wasm_bg.wasm',
  ],
  html: page,
  metrics: { width: 800, height: 800 },
  serve: (
    url,
  ) => (url.pathname === '/card.web.bundle' ? { file: bundle } : undefined),
  async run() {
    await open(false);
    for (
      const what of ['cover', 'circle', 'turn', 'stick', 'reveal', 'ticking']
    ) {
      check(
        (await animated(what)).every((count) => count === 0),
        `without the timelines ${what} is the engine's`,
      );
    }
    const expected = await rest();
    const before = {
      cover: await lag('cover', 900),
      circle: await lag('circle', 900),
    };

    await open(true);
    for (const what of ['cover', 'circle', 'turn', 'stick', 'reveal']) {
      check(
        (await animated(what)).every((count) => count === 1),
        `${what} runs in the browser`,
      );
    }
    same(
      await animated('ticking'),
      [2],
      'an element with an animation on the clock runs both in the browser',
    );
    same(
      await evaluate(
        `(() => { const [turn] = elementsOf('turn'); return [turn.style.transform !== '', turn.style.scrollSnapAlign, turn.parentElement.querySelectorAll('[l-snap]').length] })()`,
      ),
      [true, 'none', 1],
      'the snapping item states a transform and leaves its snapping to its sibling',
    );
    check(
      await evaluate(
        `elementsOf('stick')[0].parentElement.hasAttribute('l-sticky')`,
      ),
      'the sticky box is in its wrapper',
    );
    for (const [name, values] of await rest()) {
      check(
        equal(values, expected.get(name)!),
        `${name}: ${JSON.stringify(values)} vs the engine's ${
          JSON.stringify(expected.get(name))
        }`,
      );
    }
    const after = {
      cover: await lag('cover', 900),
      circle: await lag('circle', 900),
    };
    for (const id of ['cover', 'circle'] as const) {
      check(
        after[id].moving > 5 && after[id].late === 0,
        `every frame of ${id} has the value of its own offset: ${
          JSON.stringify(after[id])
        }`,
      );
    }
    console.log(
      `frames whose value was late, and by how many frames at most, engine: ${
        JSON.stringify(before)
      }, browser: ${JSON.stringify(after)}`,
    );
    same(await evaluate('errors'), [], 'no view reported an error');
  },
});
