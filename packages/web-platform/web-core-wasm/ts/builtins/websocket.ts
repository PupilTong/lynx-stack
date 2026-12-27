// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import {
  CloseEvent,
  domError,
  Event,
  EventTarget,
  installEventHandler,
  MessageEvent,
} from 'web-core-wasm:event-target';
import {
  closeSocket,
  connectionUrl,
  openSocket,
  sendSocket,
} from 'web-core-wasm-internal:network';

// The `web-core-wasm:websocket` ESM: the WHATWG WebSockets Standard's
// `WebSocket` class in a worker realm. It is imported for its effect, as
// `web-core-wasm:timers` is: `web-core-wasm:bts` imports it after
// `web-core-wasm:timers`, and a plain worker script that wants `WebSocket`
// imports it itself. It installs the global `WebSocket` as it evaluates, and
// exports `__WebCoreWasmSocketEvent`, which the host calls in a job of the
// worker with each event of a connection. The MTS realm has no `WebSocket`.
//
// The host members of `web-core-wasm-internal:network` check the URL, the
// protocols and the close arguments and open the connection; this module keeps
// the object's state and fires its events. A failure the standard names a
// `DOMException` is thrown as `domError`'s `Error` whose `name` is that name.
//
// `binaryType` is always `"arraybuffer"`: the engine has no `Blob`, so a
// binary message is an `ArrayBuffer`, and assigning `"blob"` or any other
// value leaves the attribute unchanged.
//
// The module's map from connection id to state keeps a socket with
// listeners from being collected while its connection lives; the entry goes
// at the `close` event.

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

interface SocketState {
  socket: WebSocket;
  id: number;
  url: string;
  readyState: number;
  bufferedAmount: number;
  protocol: string;
  extensions: string;
  origin: string;
}

const sockets: Map<number, SocketState> = new Map();

/** The protocol list of the constructor's `(DOMString or sequence<DOMString>)` argument. */
function protocolList(protocols: unknown): string[] {
  if (protocols === undefined) return [];
  if (typeof protocols === 'string') return [protocols];
  if (
    protocols !== null
    && typeof protocols === 'object'
    && typeof Reflect.get(protocols, Symbol.iterator) === 'function'
  ) {
    return Array.from(protocols as Iterable<unknown>, String);
  }
  return [String(protocols)];
}

/** WebIDL's `[Clamp] unsigned short` conversion. */
function clampCode(value: unknown): number {
  const number = Number(value);
  if (Number.isNaN(number)) return 0;
  const clamped = Math.min(Math.max(number, 0), 0xffff);
  const floor = Math.floor(clamped);
  const fraction = clamped - floor;
  if (fraction > 0.5) return floor + 1;
  if (fraction < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** A copy of the bytes `data` names, in a fixed-length `ArrayBuffer`. */
function bytesOf(data: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data.slice(0);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
    .buffer;
}

export class WebSocket extends EventTarget {
  static readonly CONNECTING = CONNECTING;
  static readonly OPEN = OPEN;
  static readonly CLOSING = CLOSING;
  static readonly CLOSED = CLOSED;
  declare readonly CONNECTING: 0;
  declare readonly OPEN: 1;
  declare readonly CLOSING: 2;
  declare readonly CLOSED: 3;

  declare onopen: ((event: Event) => void) | null;
  declare onmessage: ((event: MessageEvent) => void) | null;
  declare onerror: ((event: Event) => void) | null;
  declare onclose: ((event: CloseEvent) => void) | null;

  #state: SocketState;

  constructor(url: unknown, protocols?: unknown) {
    if (arguments.length === 0) {
      throw new TypeError('WebSocket requires a URL');
    }
    super();
    const given = String(url);
    const list = protocolList(protocols);
    const answer = openSocket(given, ...list);
    if (typeof answer === 'string') {
      throw domError(
        answer,
        `Failed to construct 'WebSocket': the URL '${given}' or a protocol in [${
          list.join(', ')
        }] is invalid`,
      );
    }
    for (const name of ['open', 'message', 'error', 'close']) {
      installEventHandler(this, name);
    }
    this.#state = {
      socket: this,
      id: answer,
      url: connectionUrl(answer),
      readyState: CONNECTING,
      bufferedAmount: 0,
      protocol: '',
      extensions: '',
      origin: '',
    };
    sockets.set(answer, this.#state);
  }

  get url(): string {
    return this.#state.url;
  }

  get readyState(): number {
    return this.#state.readyState;
  }

  get bufferedAmount(): number {
    return this.#state.bufferedAmount;
  }

  get extensions(): string {
    return this.#state.extensions;
  }

  get protocol(): string {
    return this.#state.protocol;
  }

  get binaryType(): string {
    return 'arraybuffer';
  }

  set binaryType(_value: unknown) {}

  send(data: unknown): undefined {
    if (arguments.length === 0) {
      throw new TypeError('WebSocket.send requires data');
    }
    const state = this.#state;
    if (state.readyState === CONNECTING) {
      throw domError(
        'InvalidStateError',
        'Failed to execute \'send\' on \'WebSocket\': still in CONNECTING state',
      );
    }
    const payload = data instanceof ArrayBuffer || ArrayBuffer.isView(data)
      ? bytesOf(data)
      : String(data);
    state.bufferedAmount += sendSocket(state.id, payload);
    return undefined;
  }

  close(code?: unknown, reason?: unknown): undefined {
    const state = this.#state;
    const answer = closeSocket(
      state.id,
      code === undefined ? undefined : clampCode(code),
      reason === undefined ? '' : String(reason),
    );
    if (typeof answer === 'string') {
      throw domError(
        answer,
        answer === 'InvalidAccessError'
          ? 'Failed to execute \'close\' on \'WebSocket\': the code must be 1000 or between 3000 and 4999'
          : 'Failed to execute \'close\' on \'WebSocket\': the reason must be at most 123 UTF-8 bytes',
      );
    }
    if (state.readyState === CONNECTING || state.readyState === OPEN) {
      state.readyState = CLOSING;
    }
    return undefined;
  }

  override get [Symbol.toStringTag]() {
    return 'WebSocket';
  }
}

for (
  const [name, value] of [
    ['CONNECTING', CONNECTING],
    ['OPEN', OPEN],
    ['CLOSING', CLOSING],
    ['CLOSED', CLOSED],
  ] as const
) {
  Object.defineProperty(WebSocket.prototype, name, { enumerable: true, value });
}

/**
 * One event of connection `id`, as the host reports it: `"open"` with the
 * negotiated protocol, the extensions and the URL's origin; `"message"` with
 * a string or an `ArrayBuffer`; `"sent"` with the byte count that reached
 * the network; `"close"` with the code, the reason and whether the close was
 * clean, the last event of the connection.
 */
export function __WebCoreWasmSocketEvent(
  id: number,
  kind: string,
  first?: unknown,
  second?: unknown,
  third?: unknown,
): undefined {
  const state = sockets.get(id);
  if (state === undefined) return undefined;
  const socket = state.socket;
  switch (kind) {
    case 'open':
      if (state.readyState !== CONNECTING) return undefined;
      state.readyState = OPEN;
      state.protocol = String(first);
      state.extensions = String(second);
      state.origin = String(third);
      socket.dispatchEvent(new Event('open'));
      break;
    case 'message':
      if (state.readyState !== OPEN) return undefined;
      socket.dispatchEvent(
        new MessageEvent('message', { data: first, origin: state.origin }),
      );
      break;
    case 'sent':
      state.bufferedAmount = Math.max(0, state.bufferedAmount - Number(first));
      break;
    case 'close':
      sockets.delete(id);
      state.readyState = CLOSED;
      if (third !== true) {
        socket.dispatchEvent(new Event('error'));
      }
      socket.dispatchEvent(
        new CloseEvent('close', {
          wasClean: third === true,
          code: first,
          reason: second,
        }),
      );
      break;
  }
  return undefined;
}

Object.defineProperty(globalThis, 'WebSocket', {
  configurable: true,
  writable: true,
  enumerable: false,
  value: WebSocket,
});
