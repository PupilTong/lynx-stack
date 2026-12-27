// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The scroll modules (`ts/scroll/`) in a real Chrome, over plain `div`s
// placed the way the applier places a box tree, with the engine's side of
// the contract played by this script.
//
//   pnpm turbo build --filter @lynx-js/web-core-wasm
//   node scripts/scroll-check.ts [--chrome <path>]
//
// A drag and a fling are the DevTools protocol's touch events, which go
// through Chrome's own gesture recognition and scroll on the compositor. The
// finger of a drag rests before it lifts; the finger of a fling (`swipe` in
// `chrome-check.ts`) lifts at speed, which Chrome flings. What they do not
// show: a real device's touch stream, and any browser but Chrome (momentum on
// iOS above all).

import {
  check,
  evaluate,
  runCheckPage,
  same,
  session,
  swipe,
  waitFor,
} from './chrome-check.ts';

const page = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
body { margin: 0 } * { box-sizing: border-box }
#root div { position: absolute; overflow-anchor: none }
</style></head><body><div id="root"></div>
<script type="module">
import { Scrollers } from '/dist/scroll/scrollers.js'
import { FoldOrder } from '/dist/scroll/fold-order.js'
import * as sticky from '/dist/scroll/sticky.js'
Object.assign(window, { FoldOrder, sticky })
const box = window.box = (parent, left, top, width, height, css = '', text = '') => {
  const e = document.createElement('div')
  e.style.cssText = 'left:' + left + 'px;top:' + top + 'px;width:' + width + 'px;height:' + height + 'px;' + css
  e.textContent = text
  parent.append(e)
  return e
}
// Every case starts on an empty page, with a frame log of the case's scroller.
window.start = (css, count, horizontal, width = 400, height = 500, length = 100) => {
  window.scrollers?.dispose()
  document.getElementById('root').replaceChildren()
  window.reports = []
  window.messages = 0
  window.frames = []
  window.scrollers = new Scrollers((batch) => { window.messages += 1; window.reports.push(...batch) })
  window.s = box(document.getElementById('root'), 0, 0, width, height, css)
  window.cells = Array.from({ length: count }, (_, i) => horizontal
    ? box(s, i * length, 0, length, height, window.cellCss ?? '', String(i))
    : box(s, 0, i * length, width, length, window.cellCss ?? '', String(i)))
  scrollers.track(1, s, origin)
  scrollers.afterFlush()
}
window.origin = { left: 0, top: 0, shiftLeft: 0, shiftTop: 0 }
window.last = () => reports.at(-1)
window.request = (serial, left, top, smooth = false, yieldsToPointer = false, continues = 0) => {
  scrollers.request(1, { serial, left, top, smooth, yieldsToPointer, continues })
  scrollers.afterFlush()
}
// The flush of an engine whose cell 2 grew by \`by\`, with the correction or
// without.
window.grow = (by, corrected = true) => {
  if (corrected) scrollers.shift(1, 0, window.sum = (window.sum ?? 0) + by)
  cells[2].style.height = parseFloat(cells[2].style.height) + by + 'px'
  for (const cell of cells.slice(3)) cell.style.top = parseFloat(cell.style.top) + by + 'px'
  scrollers.afterFlush()
}
// Where cell \`i\` is on the screen, every frame.
window.watch = (i) => {
  window.frames = []
  const run = window.frames
  const frame = () => { if (window.frames !== run) return; run.push([Math.round(cells[i].getBoundingClientRect().top), Math.round(s.scrollTop)]); requestAnimationFrame(frame) }
  requestAnimationFrame(frame)
}
window.shown = () => document.elementFromPoint(200, 100)?.textContent
window.ready = true
</script></body></html>`;

interface Report {
  left: number;
  top: number;
  reachLeft: number;
  reachTop: number;
  serial: number;
  shiftTop: number;
  atRest: boolean;
  takenOver: number;
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
const last = (): Promise<Report> => evaluate<Report>(`last()`);
const settled = (what: string): Promise<boolean> =>
  waitFor(`last()?.atRest === true`, what);
const vertical = 'overflow-x:clip;overflow-y:scroll;';
const near = (a: number, b: number, within = 1): boolean =>
  Math.abs(a - b) <= within;

async function touch(
  type: 'touchStart' | 'touchMove' | 'touchEnd',
  x = 0,
  y = 0,
): Promise<void> {
  await session.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
  });
}

/** A finger from one point to another in `steps` moves, which rests before it lifts, so that nothing is flung. */
async function drag(
  from: [number, number],
  to: [number, number],
  steps: number,
  middle?: () => Promise<void>,
): Promise<void> {
  await touch('touchStart', ...from);
  for (let i = 1; i <= steps; i += 1) {
    await touch(
      'touchMove',
      from[0] + ((to[0] - from[0]) * i) / steps,
      from[1] + ((to[1] - from[1]) * i) / steps,
    );
    await wait(8);
    if (i === Math.floor(steps / 2)) await middle?.();
  }
  await wait(250);
  await touch('touchEnd');
}

/** The largest step between two frames of the watched cell against the direction the content moves in. */
async function backwards(): Promise<number> {
  const frames = await evaluate<[number, number][]>(`frames`);
  return Math.max(0, ...frames.slice(1).map(([top], i) => top - frames[i]![0]));
}

async function requests(): Promise<void> {
  await evaluate(`start(${JSON.stringify(vertical)}, 60)`);
  await evaluate(`request(1, 0, 700)`);
  same(
    await evaluate(`s.scrollTop`),
    700,
    'an instant request is carried out in the flush',
  );
  await waitFor(`last()?.serial === 1`, 'the report of an instant request');
  let report = await last();
  same(
    [report.top, report.atRest, report.serial],
    [700, true, 1],
    'and reported handled, at rest',
  );

  await evaluate(`reports.length = 0; request(2, 0, 700)`);
  await waitFor(
    `last()?.serial === 2`,
    'the report of a request that moves nothing',
  );

  await evaluate(`reports.length = 0; request(3, 0, 1500, true)`);
  await waitFor(`last()?.serial === 3`, 'the report of a smooth request');
  report = await evaluate<Report>(`reports[0]`);
  check(
    !report.atRest && report.top < 1500,
    `a smooth request is handled when it starts: ${JSON.stringify(report)}`,
  );
  check(
    near(report.top + report.reachTop, 1500),
    `its reach is the rest of the way: ${JSON.stringify(report)}`,
  );
  await settled('the end of a smooth request');
  report = await last();
  same([report.top, report.reachTop], [1500, 0], 'and it ends at the target');
  const count = await evaluate<{ rest: number; all: number }>(
    `({ rest: reports.filter((r) => r.atRest).length, all: reports.length })`,
  );
  same(count.rest, 1, 'it rests once');
  check(count.all > 5, `it reported on the way: ${String(count.all)}`);

  await evaluate(`request(4, 0, 1500, true)`);
  await waitFor(
    `last()?.serial === 4 && last().atRest`,
    'a smooth request that goes nowhere rests too',
  );

  // The kind that gives way to a finger.
  await touch('touchStart', 200, 200);
  await evaluate(`request(5, 0, 0, false, true)`);
  await waitFor(
    `last()?.serial === 5`,
    'the report of a request that gave way',
  );
  report = await last();
  same(
    [report.top, report.atRest],
    [1500, false],
    'a yielding request leaves a held scroller where it is',
  );
  await evaluate(`request(6, 0, 900)`);
  same(await evaluate(`s.scrollTop`), 900, 'a script request moves it');
  await touch('touchEnd');
  await settled('the release');
  await evaluate(`request(7, 0, 300, false, true)`);
  same(
    await evaluate(`s.scrollTop`),
    300,
    'a yielding request moves a scroller no finger is on',
  );

  // A finger whose target a flush removes.
  await touch('touchStart', 200, 50);
  await evaluate(`document.elementFromPoint(200, 50).remove()`);
  await touch('touchEnd');
  await evaluate(`request(8, 0, 100, false, true)`);
  same(
    await evaluate(`s.scrollTop`),
    100,
    'a finger lifted from a removed cell holds no longer',
  );

  // A new scroller starts where the engine has it.
  await evaluate(
    `scrollers.untrack(1); s.scrollTop = 0; reports.length = 0; scrollers.track(1, s, { ...origin, top: 250, shiftTop: 40 }); scrollers.afterFlush()`,
  );
  await waitFor(`last() !== undefined`, 'the report of a new scroller');
  report = await last();
  same(
    [report.top, report.shiftTop, report.serial],
    [250, 40, 0],
    'its anchor sum is where it starts',
  );
  // An element moved in the DOM loses its offset; the engine names it again.
  await evaluate(`request(9, 0, 350)`);
  await waitFor(
    `last()?.serial === 9`,
    'the request of a scroller about to move',
  );
  await evaluate(
    `s.parentElement.append(document.createElement('div')); s.parentElement.append(s); window.lost = s.scrollTop
    scrollers.track(1, s, { ...origin, top: 350, shiftTop: 40 }); scrollers.afterFlush()`,
  );
  same(
    await evaluate(`[lost, s.scrollTop]`),
    [0, 350],
    'a moved scroller stands where it stood',
  );
  await wait(100);
  same((await last()).serial, 9, 'and keeps what it had handled');
}

async function reporting(): Promise<void> {
  await evaluate(
    `start(${
      JSON.stringify(vertical)
    }, 200); window.shot = 0; const count = () => { shot += 1; requestAnimationFrame(count) }; requestAnimationFrame(count)`,
  );
  await swipe(200, 450, 0, -300, 2500);
  await waitFor(`reports.length > 0`, 'a report of a drag');
  await settled('the end of a fling');
  const { messages, frames, rest } = await evaluate<
    { messages: number; frames: number; rest: number }
  >(
    `({ messages, frames: shot, rest: reports.filter((r) => r.atRest).length })`,
  );
  check(
    messages <= frames,
    `at most one message a frame: ${String(messages)} in ${String(frames)}`,
  );
  same(rest, 1, 'a drag and its fling rest once');
  same(
    (await last()).top,
    await evaluate(`s.scrollTop`),
    'the last report is where it rests',
  );
  const reports = await evaluate<Report[]>(`reports`);
  const flung = reports.filter((r) => r.reachTop > 0);
  check(
    flung.length > 5,
    `a fling tells how far it may go: ${String(flung.length)}`,
  );
  const end = reports.at(-1)!.top;
  console.log(
    `fling reach: estimated ${
      flung.slice(0, 12).map((r) => Math.round(r.reachTop)).join(' ')
    }, was ${flung.slice(0, 12).map((r) => Math.round(end - r.top)).join(' ')}`,
  );
}

async function autoScroll(): Promise<void> {
  const run = (
    serial: number,
    rate: number,
    stopAtEdge = true,
  ): Promise<unknown> =>
    evaluate(
      `scrollers.autoScroll(1, { serial: ${String(serial)}, rate: ${
        String(rate)
      }, horizontal: false, stopAtEdge: ${String(stopAtEdge)} })`,
    );
  await evaluate(`start(${JSON.stringify(vertical)}, 60)`);
  const began = await evaluate<number>(`performance.now()`);
  await run(1, 300);
  await wait(1000);
  const [now, top] = await evaluate<[number, number]>(
    `[performance.now(), s.scrollTop]`,
  );
  const rate = (top * 1000) / (now - began);
  check(rate > 260 && rate < 310, `300 px per second: ${rate.toFixed(1)}`);
  same(
    (await evaluate<Report[]>(`reports`)).some((r) => r.atRest),
    false,
    'it does not rest on the way',
  );
  await touch('touchStart', 200, 200);
  await wait(80);
  const held = await evaluate<number>(`s.scrollTop`);
  await wait(200);
  same(
    await evaluate(`s.scrollTop`),
    held,
    'it waits while a finger is on the scroller',
  );
  await touch('touchEnd');
  await wait(200);
  check((await evaluate<number>(`s.scrollTop`)) > held, 'and goes on after');
  await run(2, 0);
  await settled('a stopped auto-scroll');
  same((await last()).serial, 2, 'the stop is reported');

  await evaluate(`request(3, 0, 5400)`);
  await run(4, 1000);
  await waitFor(
    `last()?.top === 5500 && last().atRest`,
    'the end of the content',
  );
  await evaluate(`request(5, 0, 5400)`);
  await wait(200);
  same(await evaluate(`s.scrollTop`), 5400, 'it ended at the edge');
  await run(6, 1000, false);
  await waitFor(
    `last()?.top === 5500 && last().atRest`,
    'the end of the content again',
  );
  await evaluate(`request(7, 0, 5400)`);
  await waitFor(
    `s.scrollTop === 5500`,
    'one that does not stop at the edge goes on',
  );

  await evaluate(
    `window.cellCss = 'scroll-snap-align:start'; start(${
      JSON.stringify(`${vertical}scroll-snap-type:y mandatory;`)
    }, 20); window.cellCss = undefined`,
  );
  await run(8, 200);
  await wait(700);
  check(
    (await evaluate<number>(`s.scrollTop`)) > 60,
    'a mandatory snap does not hold it back',
  );
  await run(9, 0);
  same(await evaluate(`[s.style.scrollSnapType, s.scrollTop % 100]`), [
    'y mandatory',
    0,
  ], 'and is in force after it');
}

async function anchoring(): Promise<void> {
  const fresh = async (): Promise<void> => {
    await evaluate(
      `window.sum = 0; start(${
        JSON.stringify(vertical)
      }, 200); request(1, 0, 2000)`,
    );
    await settled('the start of an anchoring case');
  };
  await fresh();
  await evaluate(`grow(60)`);
  same(await evaluate(`[s.scrollTop, cells[20].getBoundingClientRect().top]`), [
    2060,
    0,
  ], 'at rest the shown cell stays');
  await waitFor(`last()?.shiftTop === 60`, 'the applied shift');
  same(
    (await last()).top,
    2060,
    'the report names the offset with the shift in it',
  );

  // Without the browser clamping first and the shift second.
  await fresh();
  await evaluate(`request(2, 0, 19500)`);
  await evaluate(
    `scrollers.shift(1, 0, -9900); for (const cell of cells.slice(101)) cell.remove(); cells.length = 101; scrollers.afterFlush()`,
  );
  same(await evaluate(`[s.scrollTop, s.scrollHeight - s.clientHeight]`), [
    9600,
    9600,
  ], 'a clamp the engine counted is not taken twice');

  // Under a finger.
  await fresh();
  await evaluate(`watch(24)`);
  await drag([200, 450], [200, 150], 30, async () => {
    await evaluate(`grow(60)`);
  });
  await settled('the end of a drag');
  const slop = 2000 + 60 + 300 - (await evaluate<number>(`s.scrollTop`));
  check(
    slop >= 0 && slop <= 20,
    `a drag goes on after a correction: ${String(slop)} px short of the finger`,
  );
  same(await backwards(), 0, 'and no frame shows a jump');
  same(
    await evaluate(`cells[24].getBoundingClientRect().top`),
    400 - 300 + slop,
    'the cell followed the finger alone',
  );

  // The control: the same without a correction jumps.
  await fresh();
  await evaluate(`watch(24)`);
  await drag([200, 450], [200, 150], 30, async () => {
    await evaluate(`grow(60, false)`);
  });
  check(
    (await backwards()) > 30,
    `without a correction it jumps: ${String(await backwards())}`,
  );

  // During a fling, one correction and then ten.
  for (const times of [1, 10]) {
    await fresh();
    await evaluate(
      `watch(24); reports.length = 0; window.left = ${
        String(times)
      }; window.at = []; s.addEventListener('touchend', () => {
      let n = 0
      s.addEventListener('scroll', () => { n += 1; if (n < 4 || left === 0) return; left -= 1; at.push(s.scrollTop); grow(60) })
    }, { once: true })`,
    );
    await swipe(200, 450, 0, -300, 2500);
    await settled('the end of a fling');
    const { at, end, left } = await evaluate<
      { at: number[]; end: number; left: number }
    >(`({ at, end: s.scrollTop, left })`);
    same(left, 0, `${String(times)} corrections came during the fling`);
    check(
      end - at.at(-1)! - 60 > 5,
      `the fling went on after ${String(times)}: ${String(at.at(-1))} to ${
        String(end)
      }`,
    );
    same(
      await backwards(),
      0,
      `and no frame of it shows a jump, ${String(times)}`,
    );
    same(
      await evaluate(`reports.filter((r) => r.atRest).length`),
      1,
      `it rests once, ${String(times)}`,
    );
  }

  // During a smooth scroll.
  await fresh();
  await evaluate(`request(2, 0, 4000, true)`);
  await waitFor(`s.scrollTop > 2300`, 'a smooth scroll on its way');
  await evaluate(`grow(60)`);
  await wait(50);
  await settled('the end of a corrected smooth scroll');
  same(
    await evaluate(`s.scrollTop`),
    4060,
    'a smooth scroll goes on to the shifted target',
  );

  // Under a wheel, which Chrome scrolls smoothly.
  await fresh();
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: 200,
    y: 200,
    deltaX: 0,
    deltaY: 400,
  });
  await waitFor(`s.scrollTop > 2050`, 'a wheel step on its way');
  const mid = await evaluate<number>(
    `(() => { const at = s.scrollTop; grow(60); return at })()`,
  );
  await wait(700);
  const wheel = await evaluate<number>(`s.scrollTop`);
  console.log(
    `wheel: corrected at ${String(mid)}, ends at ${
      String(wheel)
    } (2460 with nothing lost)`,
  );
  check(wheel >= mid + 60, 'a wheel step keeps what it had scrolled');
}

async function movedTargets(): Promise<void> {
  await evaluate(`start(${JSON.stringify(vertical)}, 60)`);
  await evaluate(`request(1, 0, 2000, true)`);
  await waitFor(
    `s.scrollTop > 400`,
    'a smooth scroll on its way to a target that moves',
  );
  await evaluate(`request(2, 0, 2600, true, false, 1)`);
  await waitFor(
    `last()?.top === 2600 && last().atRest`,
    'the end at the moved target',
  );
  same((await last()).takenOver, 0, 'which no user moved');
  // A target that moves every frame, with a snap the writes would fall under.
  await evaluate(
    `(s.style.scrollSnapType = 'y mandatory', s.scrollTop = 0, 0)`,
  );
  await waitFor(`last()?.top === 0 && last().atRest`, 'the start');
  await evaluate(`reports.length = 0; request(3, 0, 4000, true)`);
  await waitFor(
    `s.scrollTop > 0`,
    'a smooth scroll on its way to a target that moves every frame',
  );
  const way = await evaluate<number[]>(`new Promise((resolve) => {
    const at = []
    const frame = () => {
      at.push(s.scrollTop)
      if (at.length === 40) resolve(at)
      else { request(3 + at.length, 0, 4000 + at.length * 10, true, false, 3); requestAnimationFrame(frame) }
    }
    requestAnimationFrame(frame)
  })`);
  check(
    way.at(-1)! > 3000 && way.every((top, i) => i === 0 || top >= way[i - 1]!),
    `it goes on at its speed: ${JSON.stringify(way.map(Math.round))}`,
  );
  await waitFor(
    `last()?.top === ${String(4000 + 39 * 10)} && last().atRest`,
    'the end at the last target',
  );
  same(
    await evaluate(
      `[s.style.scrollSnapType, reports.filter((r) => r.atRest).length]`,
    ),
    ['y mandatory', 1],
    'at rest once, with its snap in force',
  );
  await evaluate(`(s.style.scrollSnapType = '', request(50, 0, 0, true))`);
  await waitFor(`s.scrollTop < 4200`, 'a smooth scroll on its way back');
  await evaluate(`request(51, 0, 10, true, false, 50)`);
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: 200,
    y: 200,
    deltaX: 0,
    deltaY: 40,
  });
  await waitFor(`last()?.takenOver === 51`, 'the report of a wheel');
  await wait(400);
  const wheeled = await evaluate<number>(`s.scrollTop`);
  check(wheeled > 10, `the wheel ends the smooth scroll: ${String(wheeled)}`);
  await evaluate(
    `request(52, 0, 50, true, false, 50); request(53, 0, 60, false, false, 50)`,
  );
  await waitFor(
    `last()?.serial === 53`,
    'the report of requests that continue it',
  );
  same(await evaluate(`s.scrollTop`), wheeled, 'which are dropped');
  await evaluate(`request(54, 0, 300)`);
  same(await evaluate(`s.scrollTop`), 300, 'and one of its own is not');
}

async function stickyBoxes(): Promise<void> {
  await evaluate(
    `start(${
      JSON.stringify(vertical)
    }, 20); window.head = box(s, 0, 100, 400, 50, 'z-index:1;'); window.foot = box(s, 10, 900, 300, 40)`,
  );
  const none = `{ top: null, right: null, bottom: null, left: null }`;
  await evaluate(
    `sticky.placeSticky(head, { box: { left: 0, top: 100, width: 400, height: 50 }, containing: { left: 0, top: 0, width: 400, height: 1000 }, insets: { ...${none}, top: 10 } });
    sticky.placeSticky(foot, { box: { left: 10, top: 900, width: 300, height: 40 }, containing: { left: 0, top: 300, width: 400, height: 1700 }, insets: { ...${none}, bottom: 0 } })`,
  );
  const tops = (which: string, offsets: number[]): Promise<number[]> =>
    evaluate(
      `${
        JSON.stringify(offsets)
      }.map((y) => { s.scrollTop = y; return ${which}.getBoundingClientRect().top })`,
    );
  same(await tops('head', [0, 50, 100, 500, 940, 1200]), [
    100,
    50,
    10,
    10,
    10,
    -200 - 50,
  ], 'a box with `top` sticks and leaves with its containing block');
  same(
    await tops('foot', [0, 200, 440, 480, 700]),
    [460, 460, 460, 420, 200],
    'a box with `bottom` sticks until its place shows',
  );
  same(await tops('foot', [0]), [460], 'at offset 0');
  same(
    await evaluate(
      `[foot.getBoundingClientRect().left, foot.offsetWidth, foot.offsetHeight]`,
    ),
    [10, 300, 40],
    'in its place across',
  );
  same(
    await evaluate(
      `(s.scrollTop = 300, [document.elementFromPoint(200, 30) === head, document.elementFromPoint(200, 200).textContent])`,
    ),
    [true, '5'],
    'the wrapper lets pointers through',
  );
  same(
    await evaluate(
      `[s.scrollHeight, sticky.stickyWrapperOf(head).parentElement === s]`,
    ),
    [2000, true],
    'and adds nothing to the range',
  );

  // Sideways, and from the right.
  await evaluate(
    `start('overflow-x:scroll;overflow-y:clip;', 20, true); window.side = box(s, 300, 0, 50, 100)`,
  );
  await evaluate(
    `sticky.placeSticky(side, { box: { left: 1000, top: 20, width: 50, height: 100 }, containing: { left: 0, top: 0, width: 2000, height: 500 }, insets: { ...${none}, right: 5 } })`,
  );
  same(
    await evaluate(
      `[0, 655, 800].map((x) => { s.scrollLeft = x; const r = side.getBoundingClientRect(); return [r.left, r.top] })`,
    ),
    [[345, 20], [345, 20], [200, 20]],
    'a box with `right`',
  );
  await evaluate(`sticky.releaseSticky(side)`);
  same(
    await evaluate(
      `[side.parentElement === s, side.style.position, side.style.marginRight]`,
    ),
    [true, '', ''],
    'a box sticky no longer',
  );
}

async function circular(): Promise<void> {
  const swiper = async (
    snap: string,
    items: number,
    length = 400,
  ): Promise<void> => {
    await evaluate(
      `window.cellCss = ${
        JSON.stringify(`scroll-snap-align:start;${snap}`)
      }; start('overflow-x:scroll;overflow-y:clip;scrollbar-width:none;scroll-snap-type:x mandatory', ${
        String(items)
      }, true, 400, 200, ${String(length)}); window.cellCss = undefined;
      scrollers.circular(1, { horizontal: true, period: ${
        String(items * length)
      } }); scrollers.afterFlush()`,
    );
    await settled('a circular scroller');
  };
  await swiper('scroll-snap-stop:always', 4);
  same(
    await evaluate(`[last().left, shown()]`),
    [0, '0'],
    'a circular scroller starts at the engine\'s 0',
  );
  const seen: unknown[] = [];
  for (let i = 0; i < 6; i += 1) {
    await evaluate(`reports.length = 0`);
    await drag([100, 100], [350, 100], 12);
    await settled('a swipe back');
    seen.push(await evaluate(`[last().left, shown()]`));
  }
  same(seen, [[1200, '3'], [800, '2'], [400, '1'], [0, '0'], [1200, '3'], [
    800,
    '2',
  ]], 'six swipes back over four items');
  same(
    await evaluate(
      `reports.every((r) => r.left >= 0 && r.left < 1600 && r.reachLeft === 0)`,
    ),
    true,
    'offsets stay in the period',
  );

  // A request takes the shorter way, over the seam.
  await evaluate(`request(1, 0, 0)`);
  await settled('the first item');
  await evaluate(
    `window.way = []; s.addEventListener('scroll', () => way.push(shown())); request(2, 1200, 0, true)`,
  );
  await wait(100);
  await settled('a smooth request over the seam');
  same(await evaluate(`[last().left, shown(), [...new Set(way)].join()]`), [
    1200,
    '3',
    '0,3',
  ], 'a smooth request goes the shorter way');

  // A fling over more than one period, with nothing to stop it at an item.
  await swiper('scroll-snap-stop:normal', 3, 200);
  await evaluate(
    `window.blank = 0; window.span = [Infinity, -Infinity]; window.first = s.scrollLeft
    const look = () => { const x = s.scrollLeft; span = [Math.min(span[0], x), Math.max(span[1], x)]
      for (const at of [2, 200, 397]) if (document.elementFromPoint(at, 100) === s) blank += 1
      if (looking) requestAnimationFrame(look) }
    window.looking = true; reports.length = 0; requestAnimationFrame(look)`,
  );
  await swipe(390, 100, -380, 0, 12000);
  await wait(100);
  await settled('a fling over more than a period');
  await evaluate(`looking = false`);
  const fling = await evaluate<
    {
      far: number;
      blank: number;
      left: number;
      at: string;
      raw: number;
      first: number;
    }
  >(
    `({ far: span[1] - first, blank, left: last().left, at: document.elementFromPoint(100, 100)?.textContent ?? '', raw: s.scrollLeft, first })`,
  );
  check(
    fling.far > 600,
    `it went over more than one period: ${String(fling.far)} of 600 px`,
  );
  same(fling.blank, 0, 'with an item on every sampled frame');
  same(
    [fling.left % 200, String(fling.left / 200)],
    [0, fling.at],
    'it rests on an item, the one the engine is told of',
  );
  console.log(
    `circular: one fling went ${
      String(Math.round(fling.far))
    } px over a period of 600 px`,
  );
  check(
    near(fling.raw, fling.first + fling.left),
    `and is back in the first copy: ${JSON.stringify(fling)}`,
  );

  await evaluate(`scrollers.circular(1, undefined); scrollers.afterFlush()`);
  same(
    await evaluate(
      `[s.scrollLeft, s.scrollWidth, cells.every((c) => c.style.marginLeft === '')]`,
    ),
    [Math.min(fling.left, 200), 600, true],
    'circular no longer',
  );
}

async function foldOrder(): Promise<void> {
  // A 200 px header over a 50 px toolbar: the range is 150.
  await evaluate(
    `start('overflow-y:scroll;overflow-x:clip;overscroll-behavior:contain;', 0);
    box(s, 0, 0, 400, 200); window.slot = box(s, 0, 150, 400, 500, 'overflow:clip;'); window.inner = box(slot, 0, 0, 400, 500, ${
      JSON.stringify(vertical)
    }); box(inner, 0, 0, 400, 3000);
    window.fold = new FoldOrder(s, slot); scrollers.track(2, inner, origin); scrollers.afterFlush()`,
  );
  const at = (): Promise<[number, number]> =>
    evaluate(`[Math.round(s.scrollTop), Math.round(inner.scrollTop)]`);
  const rest = (): Promise<void> => wait(700);
  same(
    await evaluate(`s.scrollHeight - s.clientHeight`),
    150,
    'the fold range',
  );
  await drag([200, 480], [200, 180], 30);
  await rest();
  const [folded, content] = await at();
  // The last step goes on by four times itself, web-core's own release.
  check(
    folded === 150 && content > 120 && content < 260,
    `one drag folds the header and scrolls the content: ${
      JSON.stringify([folded, content])
    }`,
  );
  await drag([200, 180], [200, 480], 30);
  await rest();
  const back = await at();
  check(
    back[0] < 150 && back[1] === 0,
    `and back, the content first: ${JSON.stringify(back)}`,
  );
  await evaluate(`inner.scrollTop = 400; s.scrollTop = 150`);
  await drag([200, 200], [200, 320], 10);
  await rest();
  const kept = await at();
  check(
    kept[0] === 150 && kept[1] < 300,
    `the header stays folded while the content scrolls back: ${
      JSON.stringify(kept)
    }`,
  );
  await evaluate(`inner.scrollTop = 0; s.scrollTop = 0`);
  const wheel = (deltaY: number): Promise<unknown> =>
    session.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 200,
      y: 400,
      deltaX: 0,
      deltaY,
    });
  const steps: unknown[] = [];
  for (const deltaY of [100, 100, 100, -100, -100]) {
    await wheel(deltaY);
    await wait(80);
    steps.push(await at());
  }
  same(
    steps,
    [[100, 0], [150, 0], [150, 100], [150, 0], [50, 0]],
    'the wheel folds in the same order',
  );
  same(
    await evaluate(`[1, 2].every((id) => reports.some((r) => r.id === id))`),
    true,
    'both scrollers are reported',
  );
  await evaluate(`fold.dispose(); s.scrollTop = 0`);
  await wheel(100);
  await wait(500);
  same(await at(), [0, 100], 'without it Chrome scrolls the content first');
}

async function run(): Promise<void> {
  await requests();
  await movedTargets();
  await reporting();
  await autoScroll();
  await anchoring();
  await stickyBoxes();
  await circular();
  await foldOrder();
  await evaluate(`scrollers.dispose()`);
}

await runCheckPage({
  name: 'scroll check',
  needs: ['scroll/scrollers.js'],
  html: page,
  metrics: { width: 400, height: 600 },
  prepare: async () => {
    await session.send('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: 1,
    });
  },
  run,
});
