// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

import { describe, expect, it, rstest } from '@rstest/core';
import { GlobalEventEmitter } from '../../ts/builtins/global-event-emitter.ts';

describe('Lynx GlobalEventEmitter', () => {
  it('keeps duplicate registrations, their receivers, and removes only the first match', () => {
    const emitter = new GlobalEventEmitter();
    const context = {};
    const seen: unknown[] = [];
    function listener(this: unknown, ...args: unknown[]) {
      seen.push([this, args]);
    }
    emitter.addListener('event', listener, context);
    emitter.addListener('event', listener);
    emitter.emit('event', [1, 2]);
    emitter.removeListener('event', listener);
    emitter.emit('event', [3]);
    expect(seen).toEqual([[context, [1, 2]], [emitter, [1, 2]], [emitter, [
      3,
    ]]]);
  });

  it('distinguishes an argument-list emission from a single parsed trigger payload', () => {
    const emitter = new GlobalEventEmitter();
    const listener = rstest.fn();
    emitter.addListener('event', listener);
    emitter.emit('event', [1, 2]);
    emitter.trigger('event', '[1,2]');
    emitter.trigger('event', { value: 3 });
    expect(listener.mock.calls).toEqual([[1, 2], [[1, 2]], [{ value: 3 }]]);
    expect(() => emitter.trigger('unregistered', 'invalid JSON')).not.toThrow();
    expect(() => emitter.trigger('event', 'invalid JSON')).toThrow();
  });

  it('uses native live-array iteration and propagates a listener failure', () => {
    const emitter = new GlobalEventEmitter();
    const seen: number[] = [];
    const first = () => {
      seen.push(1);
      emitter.removeListener('event', first);
    };
    emitter.addListener('event', first);
    emitter.addListener('event', () => seen.push(2));
    emitter.addListener('event', () => {
      seen.push(3);
      throw Error('failure');
    });
    emitter.addListener('event', () => seen.push(4));
    expect(() => emitter.emit('event', [])).toThrow('failure');
    expect(seen).toEqual([1, 3]);
    emitter.removeAllListeners('event');
    expect(() => emitter.emit('event', [])).not.toThrow();
  });
});

describe('main-thread events with no listener yet', () => {
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

  it('are kept and reach the listeners of the first registration for their name, in order, a job later', async () => {
    const emitter = new GlobalEventEmitter();
    GlobalEventEmitter.emitOrKeep(emitter, 'exposure', [['a']]);
    GlobalEventEmitter.emitOrKeep(emitter, 'exposure', [['b']]);
    GlobalEventEmitter.emitOrKeep(emitter, 'other', [1]);
    const first = rstest.fn();
    const second = rstest.fn();
    emitter.addListener('exposure', first);
    expect(first).not.toHaveBeenCalled();
    emitter.addListener('exposure', second);
    await settle();
    expect(first.mock.calls).toEqual([[['a']], [['b']]]);
    expect(second.mock.calls).toEqual([[['a']], [['b']]]);
    const late = rstest.fn();
    emitter.addListener('exposure', late);
    await settle();
    expect(late).not.toHaveBeenCalled();
  });

  it('queue behind the kept ones while those are being replayed', async () => {
    const emitter = new GlobalEventEmitter();
    const heard = rstest.fn();
    GlobalEventEmitter.emitOrKeep(emitter, 'event', [1]);
    emitter.addListener('event', heard);
    GlobalEventEmitter.emitOrKeep(emitter, 'event', [2]);
    await settle();
    GlobalEventEmitter.emitOrKeep(emitter, 'event', [3]);
    expect(heard.mock.calls).toEqual([[1], [2], [3]]);
  });

  it('are emitted at once while a listener hears their name, and only the last 64 are kept', async () => {
    const emitter = new GlobalEventEmitter();
    const now = rstest.fn();
    emitter.addListener('now', now);
    GlobalEventEmitter.emitOrKeep(emitter, 'now', [0]);
    expect(now.mock.calls).toEqual([[0]]);
    for (let index = 0; index < 65; index++) {
      GlobalEventEmitter.emitOrKeep(emitter, 'many', [index]);
    }
    const many = rstest.fn();
    emitter.addListener('many', many);
    await settle();
    expect(many.mock.calls.map(([index]) => index)).toEqual(
      Array.from({ length: 64 }, (_, index) => index + 1),
    );
  });

  it('leave a card\'s own emissions unkept', async () => {
    const emitter = new GlobalEventEmitter();
    emitter.emit('own', [1]);
    emitter.toggle('own', 2);
    emitter.trigger('own', 3);
    const heard = rstest.fn();
    emitter.addListener('own', heard);
    await settle();
    expect(heard).not.toHaveBeenCalled();
  });
});
