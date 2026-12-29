// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// Tests of a DevTools session over a view, for the `./cdp` entry of both runtimes.
// Each entry has its own spec, `cdp.spec.ts` and `cdp-web-core-wasm.spec.ts`, and
// both call `testSessions`. Nodes are found by the id the card gives them, because
// the entries differ in the tag names.
//
// The cases come from `web-core/tests/cdp.spec.ts`.

import type { JSHandle, Page } from '@playwright/test';
import type { LynxViewElement } from '@lynx-js/web-core/client';
import type {
  CDPNode,
  getCDPSession,
  LynxCDPSession,
} from '@lynx-js/web-core/cdp';

import { expect, test } from './fixtures.js';
import { addView, lynxXML, serveLynxXML } from './lynx-xml-card.js';

const BOX_STYLE = [
  'width: 200px',
  'height: 100px',
  'margin: 10px 12px 14px 16px',
  'border-style: solid',
  'border-width: 2px 3px 4px 5px',
  'padding: 6px 7px 8px 9px',
].join('; ');

const CARD = lynxXML({
  main: `
    globalThis.renderPage = () => {
      const page = __CreatePage('0', 0);
      __SetInlineStyles(page, 'width: 300px; height: 300px;');
      for (const [id, style] of [['box', '${BOX_STYLE}'], ['hidden', 'display: none']]) {
        const view = __CreateView(0);
        __SetID(view, id);
        __SetInlineStyles(view, style);
        __AppendElement(page, view);
      }
      __FlushElementTree();
    };`,
});

type Session = JSHandle<LynxCDPSession>;

/** The answer of a method, or the code and the message it is refused with. */
const send = (session: Session, method: string, params: object = {}) =>
  session.evaluate(
    (session, [method, params]) =>
      (session.send as (method: string, params: object) => Promise<unknown>)(
        method,
        params,
      ).catch(({ code, message }) => ({ code, message })),
    [method, params] as const,
  );

const ready = (page: Page) =>
  page.evaluateHandle(() =>
    globalThis.__lynxCDPReady as Promise<
      {
        getCDPSession: typeof getCDPSession;
        LynxCDPSession: typeof LynxCDPSession;
      }
    >
  );

const open = async (page: Page) => {
  await serveLynxXML(page, CARD);
  await page.goto('/?enableCDP=true', { waitUntil: 'load' });
  await page.evaluate(() => {
    let loads = 0;
    document.addEventListener('load', () => {
      Object.assign(globalThis, { loads: ++loads });
    });
  });
  await addView(page, {
    attributes: { style: 'width: 300px; height: 300px; margin: 40px;' },
  });
  await expect(page.locator('#box')).toBeVisible();
  await expect.poll(() => loads(page)).toBe(1);
};
const loads = (page: Page) =>
  page.evaluate(() => Reflect.get(globalThis, 'loads') as number);

const createSession = async (page: Page): Promise<Session> =>
  (await ready(page)).evaluateHandle(({ getCDPSession }) =>
    getCDPSession(document.getElementById('view') as LynxViewElement)
  );

const reload = async (page: Page) => {
  const before = await loads(page);
  await page.locator('#view').evaluate((view) =>
    (view as LynxViewElement).reload()
  );
  await expect.poll(() => loads(page)).toBe(before + 1);
};

/** The id of the document and of the node with this `id`. */
const nodeIds = async (session: Session, id = 'box') => {
  const { root } = await send(session, 'DOM.getDocument', {
    depth: -1,
    pierce: true,
  }) as { root: CDPNode };
  const find = (node: CDPNode): CDPNode | undefined => {
    if (node.attributes?.includes(id)) return node;
    for (const child of [...node.children ?? [], ...node.shadowRoots ?? []]) {
      const found = find(child);
      if (found) return found;
    }
    return undefined;
  };
  return { root: root.nodeId, node: find(root)!.nodeId };
};

/** Counts the `DOM.documentUpdated` events of the session. */
const countUpdates = async (session: Session) => {
  const updates = await session.evaluateHandle((session) => {
    const updates = { count: 0, off: () => {} };
    updates.off = session.on('DOM.documentUpdated', () => {
      updates.count += 1;
    });
    return updates;
  });
  return {
    count: () => updates.evaluate(({ count }) => count),
    off: () => updates.evaluate(({ off }) => off()),
  };
};

const highlight = async (page: Page, session: Session, nodeId: number) => {
  await send(session, 'Overlay.highlightNode', {
    nodeId,
    highlightConfig: { contentColor: { r: 100, g: 150, b: 200, a: 0.5 } },
  });
  await expect(overlay(page)).toHaveCount(1);
};
const overlay = (page: Page) => page.locator('[data-lynx-cdp-overlay="true"]');

const NO_NODE = {
  code: -32000,
  message: 'Could not find node with given id',
};

export const testSessions = () => {
  test.describe('a session', () => {
    test('is one for a view until it is disposed, and another can be made beside it', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      const same = await createSession(page);
      const other = await (await ready(page)).evaluateHandle(
        ({ LynxCDPSession }) =>
          new LynxCDPSession(
            document.getElementById('view') as LynxViewElement,
          ),
      );
      const isSame = (other: Session) =>
        session.evaluate((session, other) => session === other, other);
      expect(await isSame(same)).toBe(true);
      expect(await isSame(other)).toBe(false);
      expect(await send(session, 'Runtime.evaluate')).toEqual({
        code: -32601,
        message: `'Runtime.evaluate' wasn't found`,
      });

      await session.evaluate((session) => session.dispose());
      expect(await session.evaluate(({ isDisposed }) => isDisposed)).toBe(true);
      expect(await send(session, 'DOM.enable'))
        .toEqual({ code: -32000, message: 'Session disposed' });
      expect(await isSame(await createSession(page))).toBe(false);
      expect(await send(other, 'DOM.enable')).toEqual({});
    });

    test('tells a listener of each new document until it is taken away', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      await send(session, 'DOM.enable');
      const updates = await countUpdates(session);
      await reload(page);
      await expect.poll(updates.count).toBe(1);
      await updates.off();
      const later = await countUpdates(session);
      await reload(page);
      await expect.poll(later.count).toBe(1);
      expect(await updates.count()).toBe(1);
    });

    test('finds the node at a point of the view, under the highlight too', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      const { node } = await nodeIds(session);
      const locate = (x: number, y: number) =>
        send(session, 'DOM.getNodeForLocation', { x, y });
      expect(await locate(50, 50)).toMatchObject({
        nodeId: node,
        backendNodeId: node,
      });
      await highlight(page, session, node);
      expect(await locate(50, 50)).toMatchObject({ nodeId: node });
      expect(await locate(999, 999)).toEqual({
        code: -32000,
        message: 'Could not find node at given location',
      });
    });

    test('answers the box of an element relative to the view, and refuses a node without one', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      const { root, node } = await nodeIds(session);
      const { node: hidden } = await nodeIds(session, 'hidden');
      const boxModel = (params: object) =>
        send(session, 'DOM.getBoxModel', params);
      expect(await boxModel({ nodeId: node, backendNodeId: node })).toEqual({
        model: {
          margin: [0, 0, 228, 0, 228, 124, 0, 124],
          border: [16, 10, 216, 10, 216, 110, 16, 110],
          padding: [21, 12, 213, 12, 213, 106, 21, 106],
          content: [30, 18, 206, 18, 206, 98, 30, 98],
          width: 200,
          height: 100,
        },
      });
      expect(await boxModel({ nodeId: node, backendNodeId: node + 999 }))
        .toEqual(NO_NODE);
      expect(await boxModel({ nodeId: hidden })).toEqual({
        code: -32000,
        message: 'Could not compute box model.',
      });
      expect(await boxModel({ nodeId: root })).toEqual({
        code: -32000,
        message: 'Node is not an Element',
      });
    });

    test('has no ids, highlight or events after DOM.disable', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      await send(session, 'DOM.enable');
      const updates = await countUpdates(session);
      const { node } = await nodeIds(session);
      await highlight(page, session, node);
      await send(session, 'DOM.disable');
      await expect(overlay(page)).toHaveCount(0);
      for (const params of [{ nodeId: node }, { backendNodeId: node }]) {
        expect(await send(session, 'DOM.getBoxModel', params))
          .toEqual(NO_NODE);
      }
      await reload(page);
      expect(await updates.count()).toBe(0);
    });

    test('gives a reloaded card new ids, and drops them without an event when the view is removed', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      await send(session, 'DOM.enable');
      const updates = await countUpdates(session);
      const first = await nodeIds(session);
      await highlight(page, session, first.node);

      await reload(page);
      await expect.poll(updates.count).toBe(1);
      await expect(overlay(page)).toHaveCount(0);
      expect(await send(session, 'DOM.getBoxModel', { nodeId: first.node }))
        .toEqual(NO_NODE);
      const second = await nodeIds(session);
      expect(Math.min(second.root, second.node))
        .toBeGreaterThan(Math.max(first.root, first.node));

      await highlight(page, session, second.node);
      await page.locator('#view').evaluate((view) => view.remove());
      await expect(overlay(page)).toHaveCount(0);
      expect(await send(session, 'DOM.getBoxModel', { nodeId: second.node }))
        .toEqual(NO_NODE);
      expect(await updates.count()).toBe(1);
    });

    test('refuses the text of a sheet it does not have', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      for (const styleSheetId of ['inline:1', 'missing-sheet']) {
        expect(
          await send(session, 'CSS.setStyleSheetText', {
            styleSheetId,
            text: '.a { color: red; }',
          }),
        ).toEqual({
          code: -32000,
          message: 'No style sheet with given id found',
        });
      }
    });

    test('applies no edit of a call with a bad one', async ({ page }) => {
      await open(page);
      const session = await createSession(page);
      const { node } = await nodeIds(session);
      const { styleSheetId } = await send(session, 'CSS.createStyleSheet') as {
        styleSheetId: string;
      };
      const start = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0 };
      const good = {
        styleSheetId: `inline:${node}`,
        range: start,
        text: 'opacity: 0.5; ',
      };
      const bad = [
        [-32602, {
          styleSheetId,
          range: { startLine: 99, startColumn: 0, endLine: 99, endColumn: 5 },
          text: 'color: black;',
        }],
        [-32000, {
          styleSheetId: 'non-existent-sheet',
          range: start,
          text: 'color: red;',
        }],
      ] as const;
      const opacity = async () => {
        const { computedStyle } = await send(
          session,
          'CSS.getComputedStyleForNode',
          { nodeId: node },
        ) as { computedStyle: { name: string; value: string }[] };
        return computedStyle.find(({ name }) => name === 'opacity')?.value;
      };
      for (const [code, edit] of bad) {
        expect(
          await send(session, 'CSS.setStyleTexts', { edits: [good, edit] }),
        )
          .toMatchObject({ code });
        expect(await opacity()).toBe('1');
      }
      await send(session, 'CSS.setStyleTexts', { edits: [good] });
      expect(await opacity()).toBe('0.5');
    });
  });
};
