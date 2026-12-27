// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { beforeAll, describe, expect, it, rstest } from '@rstest/core';
import * as backgroundModule from '../../ts/builtins/intersection-observer-module.ts';
import type * as serviceModule from '../../ts/builtins/intersection-observer.ts';
import type { NodeQueryRequest } from '../../ts/builtins/selector-query.ts';

// The host's three members, standing in for the realm binding: each host
// observer is a number handed out in order, and every call is recorded with
// its buffers read back as numbers. `observeIntersection` throws for a node in
// `freedNodes`, as the binding refuses a node that is no longer live.
const hostCalls: unknown[][] = [];
let nextHost = 1;
const freedNodes = new Set<number>();
rstest.mockRequire('web-core-wasm-internal:host', () => ({
  createIntersectionObserver(
    root: number,
    margins: ArrayBuffer,
    thresholds: ArrayBuffer,
  ) {
    hostCalls.push(['create', root, [...new Float64Array(margins)], [
      ...new Float64Array(thresholds),
    ]]);
    return nextHost++;
  },
  observeIntersection(observer: number, node: number) {
    if (freedNodes.has(node)) {
      throw new TypeError('observeIntersection received a stale element id');
    }
    hostCalls.push(['observe', observer, node]);
  },
  dropIntersectionObserver(observer: number) {
    hostCalls.push(['drop', observer]);
  },
}));

// The page the node query answers over: CSS selectors by their text, node ids
// with their `id` attributes.
const selected = new Map<string, number[]>([
  ['#t', [11]],
  ['#root', [10]],
  ['#many', [21, 22]],
]);
const idAttributes = new Map<number, string>([[10, 'root'], [11, 't'], [
  21,
  'm1',
], [22, 'm2']]);
const queries: NodeQueryRequest[] = [];
rstest.mockRequire('web-core-wasm:element', () => ({
  __WebCoreWasmQueryNodes(request: NodeQueryRequest) {
    queries.push(request);
    const { token, params } = request;
    if (token.identifier === '#broken') throw new Error('not a valid selector');
    const found = token.type === 2
      ? idAttributes.has(Number(token.identifier))
        ? [Number(token.identifier)]
        : []
      : selected.get(token.identifier) ?? [];
    const field = (params as string[])[0];
    const data = found.map(node =>
      field === 'id' ? { id: idAttributes.get(node) } : { unique_id: node }
    );
    return {
      status: { code: found.length > 0 ? 0 : 2, data: '' },
      data: token.first_only ? data[0] ?? null : data,
    };
  },
}));

let service: typeof serviceModule;
const sent: unknown[][] = [];

beforeAll(async () => {
  service = await import('../../ts/builtins/intersection-observer.ts');
  service.installIntersectionSink((...args) => {
    sent.push(args);
  });
});

interface Entry {
  node: number;
  intersecting?: boolean;
  ratio: number;
  rect?: [number, number, number, number];
  intersection?: [number, number, number, number];
}

/** The host's delivery buffer: sixteen numbers per entry. */
function entries(...list: Entry[]): ArrayBuffer {
  return new Float64Array(
    list.flatMap((
      {
        node,
        intersecting = true,
        ratio,
        rect = [0, 0, 100, 80],
        intersection = rect,
      },
    ) => [
      node,
      intersecting ? 1 : 0,
      ratio,
      5,
      0,
      0,
      400,
      300,
      ...rect,
      ...intersection,
    ]),
  ).buffer;
}

function command(observerId: number, rest: Record<string, unknown>) {
  service.handleIntersectionCommand(
    { observerId, ...rest } as backgroundModule.IntersectionObserverCommand,
  );
}

function create(
  observerId: number,
  options: backgroundModule.IntersectionObserverOptions = {},
) {
  command(observerId, { type: 'create', componentId: '', options });
}

function lastHost(): number {
  return nextHost - 1;
}

describe('web-core-wasm:intersection-observer', () => {
  it('exports the service and web-core\'s helpers', () => {
    for (
      const name of [
        '__WebCoreWasmIntersections',
        'handleIntersectionCommand',
        'installIntersectionSink',
        'disposeIntersectionObservers',
        'normalizeThresholds',
        'hostThresholds',
        'marginLength',
        'hasCrossedThreshold',
      ] as const
    ) {
      expect(typeof service[name]).toBe('function');
    }
  });

  it('normalizes thresholds as web-core does', () => {
    expect(
      service.normalizeThresholds([0.5, 2, -1, Number.NaN, 0.5, 0, '0.3', 1]),
    ).toEqual([0, 0.5, 1]);
    expect(service.normalizeThresholds([])).toEqual([0]);
    expect(service.normalizeThresholds(undefined)).toEqual([0]);
    expect(service.hostThresholds([0, 0.5, 1])).toEqual([
      0,
      1e-7,
      0.5,
      0.5 + 1e-7,
      1,
    ]);
  });

  it('reads margins by web-core\'s grammar, anything else being 0px', () => {
    expect(service.marginLength(10)).toEqual([10, 0]);
    expect(service.marginLength(Number.POSITIVE_INFINITY)).toEqual([0, 0]);
    expect(service.marginLength('10px')).toEqual([10, 0]);
    expect(service.marginLength(' 50% ')).toEqual([50, 1]);
    expect(service.marginLength('-.5px')).toEqual([-0.5, 0]);
    expect(service.marginLength('12')).toEqual([12, 0]);
    for (const value of ['10rpx', '1e3px', 'abc', '', undefined, null, {}]) {
      expect(service.marginLength(value)).toEqual([0, 0]);
    }
  });

  it('crosses a threshold by moving onto, off or across it', () => {
    expect(service.hasCrossedThreshold([0.5], 0.5, 0.6)).toBe(true);
    expect(service.hasCrossedThreshold([0.5], 0.4, 0.5)).toBe(true);
    expect(service.hasCrossedThreshold([0.5], 0.4, 0.6)).toBe(true);
    expect(service.hasCrossedThreshold([0.5], 0.6, 0.7)).toBe(false);
    expect(service.hasCrossedThreshold([0.5], 0.6, 0.6)).toBe(false);
    expect(service.hasCrossedThreshold([0], -1, 0.2)).toBe(true);
  });

  it('builds the host observer at the first observe that finds a target, and notifies by web-core\'s rule', () => {
    create(1, { thresholds: [0.5, 0], initialRatio: -1 });
    command(1, {
      type: 'relativeToViewport',
      margins: { top: '10px', right: '5%', bottom: 3, left: '2rpx' },
    });
    command(1, { type: 'observe', selector: '#absent', callbackId: 0 });
    expect(hostCalls).toEqual([]);
    command(1, { type: 'observe', selector: '#t', callbackId: 1 });
    const host = lastHost();
    expect(hostCalls.splice(0)).toEqual([
      ['create', -1, [10, 0, 5, 1, 3, 0, 0, 0], [0, 1e-7, 0.5, 0.5 + 1e-7]],
      ['observe', host, 11],
    ]);
    expect(queries.at(-1)?.token).toEqual(
      {
        type: 0,
        identifier: '#t',
        component_id: '',
        first_only: true,
        root_unique_id: undefined,
      },
    );

    service.__WebCoreWasmIntersections(host, entries({ node: 11, ratio: 0.6 }));
    expect(sent.splice(0)).toEqual([[1, 1, {
      relativeRect: { left: 0, right: 400, top: 0, bottom: 300 },
      boundingClientRect: { left: 0, right: 100, top: 0, bottom: 80 },
      intersectionRect: { left: 0, right: 100, top: 0, bottom: 80 },
      intersectionRatio: 0.6,
      isIntersecting: true,
      time: 0,
      observerId: 't',
    }]]);
    service.__WebCoreWasmIntersections(host, entries({ node: 11, ratio: 0.7 }));
    expect(sent).toEqual([]);
    service.__WebCoreWasmIntersections(host, entries({ node: 11, ratio: 0.5 }));
    expect(
      sent.splice(0).map(([, , payload]) =>
        (payload as { intersectionRatio: number }).intersectionRatio
      ),
    )
      .toEqual([0.5]);
    service.__WebCoreWasmIntersections(
      host,
      entries({
        node: 11,
        intersecting: false,
        ratio: 0,
        intersection: [0, 0, 0, 0],
      }),
    );
    const [[, , left]] = sent.splice(0) as [
      [number, number, backgroundModule.IntersectionObserverPayload],
    ];
    expect([left.isIntersecting, left.intersectionRatio, left.intersectionRect])
      .toEqual([false, 0, { left: 0, right: 0, top: 0, bottom: 0 }]);
    command(1, { type: 'disconnect' });
    expect(hostCalls.splice(0)).toEqual([['drop', host]]);
    service.__WebCoreWasmIntersections(host, entries({ node: 11, ratio: 1 }));
    expect(sent).toEqual([]);
  });

  it('counts an intersection with no area as none, and lets initialRatio 0 keep an unseen first entry', () => {
    create(2);
    command(2, { type: 'observe', selector: '#t', callbackId: 0 });
    const host = lastHost();
    service.__WebCoreWasmIntersections(
      host,
      entries({ node: 11, ratio: 1, intersection: [0, 0, 0, 80] }),
    );
    expect(sent).toEqual([]);
    service.__WebCoreWasmIntersections(host, entries({ node: 11, ratio: 1 }));
    expect(sent.splice(0).map(([observerId]) => observerId)).toEqual([2]);
    command(2, { type: 'disconnect' });
    hostCalls.splice(0);
  });

  it('rebuilds the host observer over the same targets, which keep their ratios', () => {
    create(3, { initialRatio: -1 });
    command(3, { type: 'observe', selector: '#t', callbackId: 0 });
    const first = lastHost();
    service.__WebCoreWasmIntersections(first, entries({ node: 11, ratio: 1 }));
    expect(sent.splice(0)).toHaveLength(1);
    hostCalls.splice(0);
    command(3, { type: 'relativeTo', selector: '#root', margins: { left: 4 } });
    const second = lastHost();
    expect(hostCalls.splice(0)).toEqual([
      ['drop', first],
      ['create', 10, [0, 0, 0, 0, 0, 0, 4, 0], [0, 1e-7]],
      ['observe', second, 11],
    ]);
    service.__WebCoreWasmIntersections(first, entries({ node: 11, ratio: 0 }));
    service.__WebCoreWasmIntersections(second, entries({ node: 11, ratio: 1 }));
    expect(sent).toEqual([]);
    command(3, { type: 'relativeTo', selector: '#missing', margins: {} });
    expect(hostCalls.splice(0)[1]).toEqual(['create', -1, [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ], [0, 1e-7]]);
    freedNodes.add(11);
    command(3, { type: 'relativeToScreen', margins: {} });
    freedNodes.delete(11);
    const third = lastHost();
    expect(hostCalls.splice(0)).toEqual([['drop', third - 1], ['create', -1, [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ], [0, 1e-7]]]);
    command(3, { type: 'relativeToViewport', margins: {} });
    expect(hostCalls.splice(0)).toEqual([['drop', third]]);
    command(3, { type: 'disconnect' });
  });

  it('observes every match with observeAll, keeps a target\'s first callback, and reads unique ids', () => {
    create(4, { observeAll: true });
    command(4, { type: 'observe', selector: '#many', callbackId: 0 });
    const host = lastHost();
    expect(queries.at(-1)?.token.first_only).toBe(false);
    command(4, { type: 'observe', selector: '#many', callbackId: 1 });
    command(4, { type: 'observe', selector: '11', callbackId: 2 });
    expect(queries.at(-1)?.token).toMatchObject({
      type: 2,
      identifier: '11',
      first_only: true,
    });
    for (const selector of ['abc', '.class', '-1', 7, '#broken']) {
      command(4, { type: 'observe', selector, callbackId: 3 });
    }
    expect(hostCalls.splice(0)).toEqual([
      ['create', -1, [0, 0, 0, 0, 0, 0, 0, 0], [0, 1e-7]],
      ['observe', host, 21],
      ['observe', host, 22],
      ['observe', host, 11],
    ]);
    service.__WebCoreWasmIntersections(
      host,
      entries({ node: 22, ratio: 1 }, { node: 11, ratio: 1 }),
    );
    expect(
      sent.splice(0).map((
        [, callbackId, payload],
      ) => [callbackId, (payload as { observerId: string }).observerId]),
    ).toEqual([[0, 'm2'], [2, 't']]);
    create(4);
    expect(hostCalls.splice(0)).toEqual([['drop', host]]);
    command(4, { type: 'disconnect' });
  });

  it('drops every host observer at disposal and runs no command after it', () => {
    create(5);
    command(5, { type: 'observe', selector: '#t', callbackId: 0 });
    const host = lastHost();
    hostCalls.splice(0);
    service.disposeIntersectionObservers();
    expect(hostCalls.splice(0)).toEqual([['drop', host]]);
    create(6);
    command(6, { type: 'observe', selector: '#t', callbackId: 0 });
    expect(hostCalls).toEqual([]);
  });
});

describe('web-core-wasm:intersection-observer-module', () => {
  it('posts web-core\'s commands with web-core\'s defaults', () => {
    const posted: unknown[] = [];
    const module = backgroundModule.createIntersectionObserverModule(command =>
      posted.push(command)
    );
    expect(Object.keys(module)).toEqual(
      [
        'createIntersectionObserver',
        'relativeTo',
        'relativeToViewport',
        'relativeToScreen',
        'observe',
        'disconnect',
      ],
    );
    module.createIntersectionObserver(1, 'component-id', {
      thresholds: [0.5],
      initialRatio: -1,
    });
    module.createIntersectionObserver(2, '');
    module.relativeTo(1, '#root', { top: 10 });
    module.relativeToViewport(1, { right: 20 });
    module.relativeToScreen(1);
    module.observe(1, '#target', 4);
    module.disconnect(1);
    expect(posted).toEqual([
      {
        type: 'create',
        observerId: 1,
        componentId: 'component-id',
        options: { thresholds: [0.5], initialRatio: -1, observeAll: false },
      },
      {
        type: 'create',
        observerId: 2,
        componentId: '',
        options: { thresholds: [0], initialRatio: 0, observeAll: false },
      },
      {
        type: 'relativeTo',
        observerId: 1,
        selector: '#root',
        margins: { left: 0, right: 0, top: 10, bottom: 0 },
      },
      {
        type: 'relativeToViewport',
        observerId: 1,
        margins: { left: 0, right: 20, top: 0, bottom: 0 },
      },
      {
        type: 'relativeToScreen',
        observerId: 1,
        margins: { left: 0, right: 0, top: 0, bottom: 0 },
      },
      { type: 'observe', observerId: 1, selector: '#target', callbackId: 4 },
      { type: 'disconnect', observerId: 1 },
    ]);
  });

  it('runs lynx-core\'s manager and observers over whichever module NativeModules holds', () => {
    const first: unknown[] = [], second: unknown[] = [];
    const nativeModules: Record<string, object> = {
      IntersectionObserverModule: backgroundModule
        .createIntersectionObserverModule(command => first.push(command)),
    };
    const manager = new backgroundModule.IntersectionObserverManager(
      nativeModules,
    );
    const observer = manager.createIntersectionObserver('');
    expect(observer.relativeTo('#root')).toBe(observer);
    const calls: unknown[] = [];
    observer.observe('#none', data => calls.push(['none', data]));
    observer.observe('#t', data => calls.push(['t', data]));
    expect(first).toEqual([
      {
        type: 'create',
        observerId: 0,
        componentId: '',
        options: { thresholds: [0], initialRatio: 0, observeAll: false },
      },
      {
        type: 'relativeTo',
        observerId: 0,
        selector: '#root',
        margins: { left: 0, right: 0, top: 0, bottom: 0 },
      },
      { type: 'observe', observerId: 0, selector: '#none', callbackId: 0 },
      { type: 'observe', observerId: 0, selector: '#t', callbackId: 1 },
    ]);
    manager.getObserver(0)?.invokeCallback(1, 'entry');
    manager.getObserver(0)?.invokeCallback(2, 'ignored');
    expect(calls).toEqual([['t', 'entry']]);

    nativeModules['IntersectionObserverModule'] = backgroundModule
      .createIntersectionObserverModule(command => second.push(command));
    const next = manager.createIntersectionObserver('', { thresholds: [1] });
    expect(second).toEqual([{
      type: 'create',
      observerId: 1,
      componentId: '',
      options: { thresholds: [1], initialRatio: 0, observeAll: false },
    }]);
    observer.disconnect();
    expect(first.at(-1)).toEqual({ type: 'disconnect', observerId: 0 });
    expect(manager.getObserver(0)).toBeNull();
    expect(manager.getObserver(1)).toBe(next);
    expect(manager.createIntersectionObserver('')._id).toBe(2);
  });
});
