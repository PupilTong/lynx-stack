// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Behavior tests for `web-core-wasm:websocket` over a recording stand-in for
// `web-core-wasm-internal:network`.
//
// What is pinned here is what websocket.ts decides: the object's state, the
// order and shape of its events, `bufferedAmount`, the argument forms the
// constructor and `close` take, and which errors they throw by name. The
// checks the host makes are stood in for by their outcomes.

import { afterEach, describe, expect, it, rstest } from '@rstest/core';
import * as eventTarget from '../../ts/builtins/event-target.ts';

rstest.mockRequire('web-core-wasm:event-target', () => eventTarget);
rstest.mockRequire('web-core-wasm-internal:network', () => ({
  openSocket: (url: string, ...protocols: string[]): number | string => {
    host.calls.push(['openSocket', url, ...protocols]);
    if (url.startsWith('bad:')) return 'SyntaxError';
    const id = ++host.next;
    host.urls.set(id, url.replace(/^http/, 'ws'));
    return id;
  },
  connectionUrl: (id: number): string => host.urls.get(id) ?? '',
  sendSocket: (id: number, data: string | ArrayBuffer): number => {
    host.calls.push(['sendSocket', id, data]);
    return typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
  },
  closeSocket: (
    id: number,
    code: number | undefined,
    reason: string,
  ): string | undefined => {
    host.calls.push(['closeSocket', id, code, reason]);
    if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999)) {
      return 'InvalidAccessError';
    }
    if (Buffer.byteLength(reason) > 123) return 'SyntaxError';
    return undefined;
  },
}));

import {
  WebSocket,
  __WebCoreWasmSocketEvent,
} from '../../ts/builtins/websocket.ts';

/** What the stand-in host was asked, and the URL it answered for each id. */
const host = {
  next: 0,
  calls: [] as unknown[][],
  urls: new Map<number, string>(),
};

/** What the realm's installed reporter was handed. */
const reports: unknown[] = [];
eventTarget.installExceptionReporter(error => {
  reports.push(error);
});

afterEach(() => {
  host.calls.length = 0;
  reports.length = 0;
});

/** A socket, the id the host gave it, and every event it fired as a string. */
function socket(
  ...args: unknown[]
): { socket: WebSocket; id: number; seen: string[] } {
  const created = Reflect.construct(WebSocket, args) as WebSocket;
  const seen: string[] = [];
  for (const type of ['open', 'message', 'error', 'close']) {
    created.addEventListener(type, (event: eventTarget.Event) => {
      seen.push(`${event.type} ${created.readyState}`);
    });
  }
  return { socket: created, id: host.next, seen };
}

function open(id: number, protocol = '', extensions = ''): void {
  __WebCoreWasmSocketEvent(id, 'open', protocol, extensions, 'ws://a.test');
}

function caught(body: () => unknown): unknown {
  try {
    body();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
}

describe('WebSocket', () => {
  it('has its four constants on the class and the prototype, and is the global', () => {
    expect([
      WebSocket.CONNECTING,
      WebSocket.OPEN,
      WebSocket.CLOSING,
      WebSocket.CLOSED,
    ])
      .toEqual([0, 1, 2, 3]);
    const { socket: created } = socket('ws://a.test/');
    expect([created.CONNECTING, created.OPEN, created.CLOSING, created.CLOSED])
      .toEqual([0, 1, 2, 3]);
    expect(Object.hasOwn(WebSocket.prototype, 'OPEN')).toBe(true);
    expect(Reflect.get(globalThis, 'WebSocket')).toBe(WebSocket);
    expect(Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')?.enumerable)
      .toBe(false);
  });

  it('hands the host the protocols as separate strings, in every argument form', () => {
    socket('ws://a.test/');
    socket('ws://a.test/', 'chat');
    socket('ws://a.test/', ['chat', 'json']);
    socket('ws://a.test/', new Set(['x', 'y']));
    socket(new URL('http://a.test/u'), undefined);
    expect(host.calls).toEqual([
      ['openSocket', 'ws://a.test/'],
      ['openSocket', 'ws://a.test/', 'chat'],
      ['openSocket', 'ws://a.test/', 'chat', 'json'],
      ['openSocket', 'ws://a.test/', 'x', 'y'],
      ['openSocket', 'http://a.test/u'],
    ]);
    const { socket: created } = socket('http://a.test/u');
    expect(created.url).toBe('ws://a.test/u');
    expect(caught(() => Reflect.construct(WebSocket, []))).toBeInstanceOf(
      TypeError,
    );
  });

  it('throws a refused URL or protocol as an Error named SyntaxError', () => {
    const error = caught(() =>
      new WebSocket('bad://a.test/', ['a b'])
    ) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('SyntaxError');
    expect(error.message).toContain('bad://a.test/');
  });

  it('opens, delivers text and binary messages with the origin, and closes cleanly', () => {
    const { socket: created, id, seen } = socket('ws://a.test/', 'chat');
    expect(created.readyState).toBe(WebSocket.CONNECTING);
    __WebCoreWasmSocketEvent(id, 'message', 'too early');
    expect(seen).toEqual([]);
    open(id, 'chat', 'permessage-deflate');
    expect([created.readyState, created.protocol, created.extensions])
      .toEqual([WebSocket.OPEN, 'chat', 'permessage-deflate']);

    const messages: eventTarget.MessageEvent[] = [];
    created.onmessage = event => {
      messages.push(event);
    };
    const bytes = new Uint8Array([1, 2]).buffer;
    __WebCoreWasmSocketEvent(id, 'message', 'hello');
    __WebCoreWasmSocketEvent(id, 'message', bytes);
    expect(
      messages.map(
        event => [event.type, event.data, event.origin, event.target],
      ),
    )
      .toEqual([
        ['message', 'hello', 'ws://a.test', created],
        ['message', bytes, 'ws://a.test', created],
      ]);
    expect(messages[0]).toBeInstanceOf(eventTarget.MessageEvent);

    const closes: eventTarget.CloseEvent[] = [];
    created.onclose = event => {
      closes.push(event);
    };
    __WebCoreWasmSocketEvent(id, 'close', 1000, 'done', true);
    expect(seen).toEqual(['open 1', 'message 1', 'message 1', 'close 3']);
    expect(closes.map(event => [event.wasClean, event.code, event.reason]))
      .toEqual([[true, 1000, 'done']]);
    expect(closes[0]).toBeInstanceOf(eventTarget.CloseEvent);

    __WebCoreWasmSocketEvent(id, 'message', 'after the end');
    __WebCoreWasmSocketEvent(id, 'close', 1006, '', false);
    expect(seen).toHaveLength(4);
  });

  it('fires error before close on an unclean close', () => {
    const { socket: created, id, seen } = socket('ws://a.test/');
    const order: string[] = [];
    created.onerror = event => {
      order.push(`onerror ${event.type}`);
    };
    created.onclose = event => {
      order.push(`onclose ${event.code} ${event.wasClean}`);
    };
    __WebCoreWasmSocketEvent(id, 'close', 1006, '', false);
    expect(seen).toEqual(['error 3', 'close 3']);
    expect(order).toEqual(['onerror error', 'onclose 1006 false']);
  });

  it('refuses send while connecting and keeps bufferedAmount by the host\'s byte counts', () => {
    const { socket: created, id } = socket('ws://a.test/');
    const refused = caught(() => created.send('x')) as Error;
    expect(refused.name).toBe('InvalidStateError');
    expect(host.calls.filter(call => call[0] === 'sendSocket')).toEqual([]);

    open(id);
    created.send('é');
    const view = new Uint8Array([1, 2, 3, 4]);
    created.send(view.subarray(1, 3));
    view[1] = 9;
    created.send(new Uint8Array([5]).buffer);
    const sent = host.calls.filter(call => call[0] === 'sendSocket');
    expect(sent[0]).toEqual(['sendSocket', id, 'é']);
    expect(Array.from(new Uint8Array(sent[1]![2] as ArrayBuffer))).toEqual([
      2,
      3,
    ]);
    expect(Array.from(new Uint8Array(sent[2]![2] as ArrayBuffer))).toEqual([5]);
    expect(created.bufferedAmount).toBe(5);

    __WebCoreWasmSocketEvent(id, 'sent', 2);
    expect(created.bufferedAmount).toBe(3);
    created.close();
    created.send('ab');
    expect(created.readyState).toBe(WebSocket.CLOSING);
    expect(created.bufferedAmount).toBe(5);
    __WebCoreWasmSocketEvent(id, 'close', 1005, '', true);
    expect(created.bufferedAmount).toBe(5);
    created.send('c');
    expect(created.bufferedAmount).toBe(6);
  });

  it('checks close\'s arguments in every state and moves to CLOSING only from CONNECTING or OPEN', () => {
    const { socket: created, id } = socket('ws://a.test/');
    const invalid = caught(() => created.close(1001)) as Error;
    expect(invalid.name).toBe('InvalidAccessError');
    expect(created.readyState).toBe(WebSocket.CONNECTING);
    expect((caught(() => created.close(1000, 'é'.repeat(62))) as Error).name)
      .toBe('SyntaxError');
    expect((caught(() => created.close(Number.NaN)) as Error).name).toBe(
      'InvalidAccessError',
    );

    created.close(1000.5, 7);
    expect(created.readyState).toBe(WebSocket.CLOSING);
    created.close(3000);
    expect(created.readyState).toBe(WebSocket.CLOSING);
    expect(host.calls.filter(call => call[0] === 'closeSocket').slice(-2))
      .toEqual([
        ['closeSocket', id, 1000, '7'],
        ['closeSocket', id, 3000, ''],
      ]);

    __WebCoreWasmSocketEvent(id, 'close', 1000, '', true);
    expect((caught(() => created.close(2000)) as Error).name).toBe(
      'InvalidAccessError',
    );
    expect((caught(() => created.close(4999.5)) as Error).name).toBe(
      'InvalidAccessError',
    );
    expect(host.calls.at(-1)).toEqual(['closeSocket', id, 5000, '']);
    created.close(3000.5);
    expect(host.calls.at(-1)).toEqual(['closeSocket', id, 3000, '']);
    expect(created.readyState).toBe(WebSocket.CLOSED);
  });

  it('keeps handler attributes and listeners as separate registrations', () => {
    const { socket: created, id } = socket('ws://a.test/');
    const order: string[] = [];
    const listener = () => {
      order.push('listener');
    };
    created.onopen = listener;
    created.addEventListener('open', listener);
    created.addEventListener('open', () => {
      throw new Error('thrown by a listener');
    });
    created.addEventListener('open', () => {
      order.push('after the throw');
    });
    expect(created.onopen).toBe(listener);
    open(id);
    expect(order).toEqual(['listener', 'listener', 'after the throw']);
    expect(reports).toHaveLength(1);

    created.onopen = null;
    expect(created.onopen).toBe(null);
  });

  it('answers arraybuffer for binaryType whatever is assigned', () => {
    const { socket: created } = socket('ws://a.test/');
    expect(created.binaryType).toBe('arraybuffer');
    created.binaryType = 'blob';
    expect(created.binaryType).toBe('arraybuffer');
    created.binaryType = 'arraybuffer';
    expect(created.binaryType).toBe('arraybuffer');
  });
});
