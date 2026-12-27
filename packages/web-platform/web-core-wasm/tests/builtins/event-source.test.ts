// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Behavior tests for `web-core-wasm:event-source` over a recording stand-in for
// `web-core-wasm-internal:network`.
//
// What is pinned here is what event-source.ts decides: `readyState`, the
// events each host report fires, the event type a stream names, the
// constructor's argument forms, and that `close()` releases the connection
// once and silences it. The stream itself (the parser, the reconnection) is
// the host's.

import { afterEach, describe, expect, it, rstest } from '@rstest/core';
import * as eventTarget from '../../ts/builtins/event-target.ts';

rstest.mockRequire('web-core-wasm:event-target', () => eventTarget);
rstest.mockRequire('web-core-wasm-internal:network', () => ({
  openEventStream: (url: string, withCredentials: boolean): number | string => {
    host.calls.push(['openEventStream', url, withCredentials]);
    if (url.startsWith('bad:')) return 'SyntaxError';
    const id = ++host.next;
    host.urls.set(id, new URL(url, 'https://cards.test/').href);
    return id;
  },
  connectionUrl: (id: number): string => host.urls.get(id) ?? '',
  releaseConnection: (id: number): undefined => {
    host.calls.push(['releaseConnection', id]);
    return undefined;
  },
}));

import {
  EventSource,
  __WebCoreWasmEventSourceEvent,
} from '../../ts/builtins/event-source.ts';

const host = {
  next: 0,
  calls: [] as unknown[][],
  urls: new Map<number, string>(),
};

afterEach(() => {
  host.calls.length = 0;
});

function source(
  ...args: unknown[]
): { source: EventSource; id: number; seen: string[] } {
  const created = Reflect.construct(EventSource, args) as EventSource;
  const seen: string[] = [];
  for (const type of ['open', 'message', 'error', 'tick']) {
    created.addEventListener(type, (event: eventTarget.Event) => {
      seen.push(
        event instanceof eventTarget.MessageEvent
          ? `${event.type} ${event.data} ${event.lastEventId} ${event.origin}`
          : `${event.type} ${created.readyState}`,
      );
    });
  }
  return { source: created, id: host.next, seen };
}

function caught(body: () => unknown): unknown {
  try {
    body();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
}

describe('EventSource', () => {
  it('has its three constants on the class and the prototype, and is the global', () => {
    expect([EventSource.CONNECTING, EventSource.OPEN, EventSource.CLOSED])
      .toEqual([0, 1, 2]);
    const { source: created } = source('/events');
    expect([created.CONNECTING, created.OPEN, created.CLOSED]).toEqual([
      0,
      1,
      2,
    ]);
    expect(Reflect.get(globalThis, 'EventSource')).toBe(EventSource);
  });

  it('takes withCredentials from its init dictionary and answers the absolute URL', () => {
    const { source: plain } = source('/events');
    const { source: credentialed } = source('/events', { withCredentials: 1 });
    source('/events', null);
    expect(host.calls).toEqual([
      ['openEventStream', '/events', false],
      ['openEventStream', '/events', true],
      ['openEventStream', '/events', false],
    ]);
    expect([plain.url, plain.withCredentials, credentialed.withCredentials])
      .toEqual(['https://cards.test/events', false, true]);
    expect(plain.readyState).toBe(EventSource.CONNECTING);
    expect(caught(() => source('/events', 5))).toBeInstanceOf(TypeError);
    expect(caught(() => Reflect.construct(EventSource, []))).toBeInstanceOf(
      TypeError,
    );
    const refused = caught(() => new EventSource('bad://')) as Error;
    expect([refused instanceof Error, refused.name]).toEqual([
      true,
      'SyntaxError',
    ]);
  });

  it('opens, dispatches each event under its type, and reconnects', () => {
    const { source: created, id, seen } = source('/events');
    const handled: string[] = [];
    created.onopen = () => {
      handled.push('onopen');
    };
    created.onmessage = event => {
      handled.push(`onmessage ${event.data}`);
    };
    created.onerror = () => {
      handled.push('onerror');
    };
    __WebCoreWasmEventSourceEvent(id, 'open', 'https://feed.test');
    expect(created.readyState).toBe(EventSource.OPEN);
    __WebCoreWasmEventSourceEvent(id, 'message', 'message', 'one', '');
    __WebCoreWasmEventSourceEvent(id, 'message', 'tick', 'two', '2');
    __WebCoreWasmEventSourceEvent(id, 'reconnecting');
    expect(created.readyState).toBe(EventSource.CONNECTING);
    __WebCoreWasmEventSourceEvent(id, 'open', 'https://feed.test');
    expect(seen).toEqual([
      'open 1',
      'message one  https://feed.test',
      'tick two 2 https://feed.test',
      'error 0',
      'open 1',
    ]);
    expect(handled).toEqual(['onopen', 'onmessage one', 'onerror', 'onopen']);
  });

  it('closes on failure with one error event, and close() then releases nothing', () => {
    const { source: created, id, seen } = source('/events');
    __WebCoreWasmEventSourceEvent(id, 'failed');
    expect(created.readyState).toBe(EventSource.CLOSED);
    expect(seen).toEqual(['error 2']);
    created.close();
    expect(host.calls.filter(call => call[0] === 'releaseConnection')).toEqual(
      [],
    );
  });

  it('releases its connection once at close() and ignores what arrives after', () => {
    const { source: created, id, seen } = source('/events');
    __WebCoreWasmEventSourceEvent(id, 'open', 'https://feed.test');
    created.close();
    created.close();
    expect(created.readyState).toBe(EventSource.CLOSED);
    expect(host.calls.filter(call => call[0] === 'releaseConnection'))
      .toEqual([['releaseConnection', id]]);
    __WebCoreWasmEventSourceEvent(id, 'message', 'message', 'late', '');
    __WebCoreWasmEventSourceEvent(id, 'reconnecting');
    __WebCoreWasmEventSourceEvent(id, 'failed');
    expect(seen).toEqual(['open 1']);
  });
});
