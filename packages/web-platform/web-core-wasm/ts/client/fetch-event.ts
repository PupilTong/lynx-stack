// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Derived from `packages/web-platform/web-core` 0.29.0,
// `ts/client/mainthread/LynxFetchEvent.ts`.
//
// The `fetch` event of `<lynx-view>` is public API: a page answers a view's
// bundle and script requests through it. The event class and its dispatch
// keep web-core's behaviour. web-core's dispatch also checks the response and
// posts its status and headers beside the body; here the dispatch returns the
// page's `Response`, which the runtime reads (`ts/runtime/instance.ts`).

/**
 * The options of a {@link LynxFetchEvent}.
 */
export interface LynxFetchEventInit extends EventInit {
  /**
   * The request that is about to be fetched.
   */
  request: Request;
}

const responses = new WeakMap<LynxFetchEvent, Promise<Response>>();

/**
 * The `fetch` event of `<lynx-view>`, fired before the view fetches a resource
 * so that the page can provide the response, the way a service worker's
 * `FetchEvent` does.
 *
 * It is fired for the template bundles of the view (the card, its lazy
 * components and its external bundles) and for the scripts its background
 * thread loads asynchronously over http(s). It bubbles and is composed, so a
 * listener on an ancestor can answer for several views; the view is the
 * event's `target`.
 *
 * Call {@link LynxFetchEvent.respondWith | respondWith()} synchronously in the
 * listener to provide the response. Otherwise the view fetches the request
 * itself, as it does without a listener. A template bundle that was already
 * loaded by any view in the document is reused without a new event.
 *
 * The view reads the response body; `respondWith()` does not read it.
 *
 * @example
 * ```ts
 * view.addEventListener('fetch', (event) => {
 *   const fetchEvent = event as LynxFetchEvent;
 *   const { request } = fetchEvent;
 *   if (new URL(request.url).pathname.endsWith('.web.bundle')) {
 *     fetchEvent.respondWith(
 *       caches.match(request).then((cached) => cached ?? fetch(request)),
 *     );
 *   }
 * });
 * ```
 */
export class LynxFetchEvent extends Event {
  /**
   * The request the view is about to fetch.
   */
  readonly request: Request;

  constructor(type: string, init: LynxFetchEventInit) {
    super(type, init);
    this.request = init.request;
  }

  /**
   * Provides the response to the request instead of letting the view fetch it.
   *
   * It must be called synchronously while the event is dispatched, at most
   * once, and stops the event from reaching other listeners. The fetch fails
   * with a network error if `response` rejects or does not resolve to a
   * `Response` whose body is unused, or if the response is an error, opaque or
   * opaque-redirect response (see `Response.type`).
   *
   * @throws `InvalidStateError` `DOMException` when called after the dispatch
   * or more than once.
   */
  respondWith(response: Response | PromiseLike<Response>): void {
    if (this.eventPhase === 0 /* Event.NONE */) {
      throw new DOMException(
        'respondWith() must be called synchronously in a fetch event listener.',
        'InvalidStateError',
      );
    }
    if (responses.has(this)) {
      throw new DOMException(
        'respondWith() has already been called.',
        'InvalidStateError',
      );
    }
    this.stopImmediatePropagation();
    responses.set(this, Promise.resolve(response));
  }
}

/**
 * Fires a `fetch` event for `request` on `target` (a `<lynx-view>`), bubbling
 * and composed.
 *
 * @returns `undefined` when no listener called `respondWith()`, so the caller
 * fetches the request itself; otherwise the value given to `respondWith()`,
 * which the caller checks before reading its body.
 */
export function dispatchLynxFetchEvent(
  target: EventTarget,
  request: Request,
): Promise<Response> | undefined {
  const event = new LynxFetchEvent('fetch', {
    request,
    bubbles: true,
    composed: true,
  });
  target.dispatchEvent(event);
  return responses.get(event);
}
