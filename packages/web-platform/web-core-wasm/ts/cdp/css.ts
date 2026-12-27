// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The CSS domain: computed values, the inline style and the matched rules of an
// element, and the edits of inline styles and of the sheets a session creates.
//
// Every value is the engine's, which has the card's CSS as written. So an edit
// is Lynx CSS the engine parses, and the text of an inline style is the one the
// card or an edit gave it. The engine keeps no text of a sheet, so the session
// keeps that of its own; the card's sheets have none, and a rule of one has no
// `styleSheetId` and cannot be edited.
//
// The engine's sheet numbers are of one card. After a reset the card is
// another, so the sheets are forgotten and not removed.

import { splitRecord } from '../builtins/record.ts';
import {
  type MatchedRule,
  readMatchedStyles,
  type StyleDeclaration,
} from '../shared/matched-styles.ts';
import type { DomDomain } from './dom.ts';
import {
  checkObject,
  checkString,
  fail,
  invalid,
  replaceRange,
} from './params.ts';
import type {
  CDPParams,
  CDPResult,
  CSSProperty,
  CSSStyle,
  EmptyResult,
  RuleMatch,
  StyleSheetOrigin,
} from './types.ts';

interface CreatedSheet {
  /** The engine's number of it. */
  readonly number: number;
  text: string;
}

function propertyOf(
  { name, value, important }: StyleDeclaration,
): CSSProperty & { text: string } {
  const priority = important ? ' !important' : '';
  return { name, value, important, text: `${name}: ${value}${priority};` };
}

function originOf(
  origin: MatchedRule['origin'],
  created: string | undefined,
): StyleSheetOrigin {
  if (created !== undefined) return 'inspector';
  return origin === 'user-agent' ? 'user-agent' : 'regular';
}

/** A matched rule as CDP's; `created` is the id of the session's sheet it is of. */
export function ruleMatch(
  { origin, selectors, declarations }: MatchedRule,
  created: string | undefined,
): RuleMatch {
  const sheet = created === undefined ? {} : { styleSheetId: created };
  const cssProperties = declarations.map(propertyOf);
  return {
    rule: {
      ...sheet,
      origin: originOf(origin, created),
      selectorList: {
        selectors: selectors.map(({ text }) => ({ text })),
        text: selectors.map(({ text }) => text).join(', '),
      },
      style: {
        ...sheet,
        cssProperties,
        shorthandEntries: [],
        cssText: cssProperties.map(({ text }) => text).join(' '),
      },
    },
    matchingSelectors: selectors.flatMap(({ matches }, index) =>
      matches ? [index] : []
    ),
  };
}

/** The text between the braces around the offset `at`, and none outside every block. */
function blockAround(text: string, at: number): string {
  const open = text.slice(0, at).lastIndexOf('{');
  if (open === -1 || text.slice(open, at).includes('}')) return '';
  const close = text.indexOf('}', at);
  return text.slice(open + 1, close === -1 ? undefined : close).trim();
}

export class CssDomain {
  readonly #dom: DomDomain;
  readonly #sheets = new Map<string, CreatedSheet>();
  #created = 0;

  constructor(dom: DomDomain) {
    this.#dom = dom;
  }

  enable(): EmptyResult {
    return {};
  }

  disable(): EmptyResult {
    return {};
  }

  getComputedStyleForNode(
    { nodeId }: CDPParams<'CSS.getComputedStyleForNode'>,
  ): CDPResult<'CSS.getComputedStyleForNode'> {
    const node = this.#dom.element({ nodeId });
    const { engine } = this.#dom.card();
    const fields = splitRecord(engine.getComputedStyleMap(node, '', 1));
    const computedStyle = [];
    for (let at = 0; at < fields.length; at += 2) {
      computedStyle.push({ name: fields[at]!, value: fields[at + 1]! });
    }
    return { computedStyle };
  }

  getMatchedStylesForNode(
    { nodeId }: CDPParams<'CSS.getMatchedStylesForNode'>,
  ): CDPResult<'CSS.getMatchedStylesForNode'> {
    const node = this.#dom.element({ nodeId });
    const created = new Map(
      Array.from(this.#sheets, ([id, { number }]) => [number, id]),
    );
    return {
      inlineStyle: this.#inlineStyle(node),
      matchedCSSRules: this.#matched(node).rules.map((rule) =>
        ruleMatch(rule, rule.sheet && created.get(rule.sheet.number))
      ),
    };
  }

  createStyleSheet(): CDPResult<'CSS.createStyleSheet'> {
    const number = this.#dom.card().calls.createInspectorSheet('')
      ?? fail('No card is shown');
    this.#created += 1;
    const styleSheetId = `inspector-stylesheet-${String(this.#created)}`;
    this.#sheets.set(styleSheetId, { number, text: '' });
    return { styleSheetId };
  }

  setStyleSheetText(
    { styleSheetId, text }: CDPParams<'CSS.setStyleSheetText'>,
  ): CDPResult<'CSS.setStyleSheetText'> {
    checkString(text, 'text');
    this.#write(this.#sheet(styleSheetId), text);
    return {};
  }

  setStyleTexts(
    { edits }: CDPParams<'CSS.setStyleTexts'>,
  ): CDPResult<'CSS.setStyleTexts'> {
    if (!Array.isArray(edits)) {
      invalid('Invalid parameters: edits must be an array');
    }
    // The range of an edit is in the text the edits before it leave.
    const texts = new Map<string, string>();
    const planned = edits.map((edit) => {
      checkObject(edit, 'an edit');
      const { styleSheetId, range, text } = edit;
      checkString(styleSheetId, 'styleSheetId');
      checkString(text, 'text');
      const target = this.#target(styleSheetId);
      const next = replaceRange(
        texts.get(styleSheetId) ?? target.text,
        range,
        text,
      );
      texts.set(styleSheetId, next.text);
      return () => target.apply(next.text, next.start);
    });
    return { styles: planned.map((apply) => apply()) };
  }

  /** The card is gone, and its sheets with it. */
  forget(): void {
    this.#sheets.clear();
  }

  dispose(): void {
    const sheets = [...this.#sheets.values()];
    this.forget();
    const card = this.#dom.view.inspectedCard;
    for (const { number } of sheets) card?.calls.removeInspectorSheet(number);
  }

  #sheet(id: string): CreatedSheet {
    return this.#sheets.get(id) ?? fail('No style sheet with given id found');
  }

  #write(sheet: CreatedSheet, text: string): void {
    this.#dom.card().calls.replaceInspectorSheet(sheet.number, text);
    sheet.text = text;
  }

  /** What an edit of `styleSheetId` changes: its text now, and how another is applied. */
  #target(
    styleSheetId: string,
  ): { text: string; apply: (text: string, at: number) => CSSStyle } {
    const inline = /^inline:(\d+)$/.exec(styleSheetId);
    const { engine, calls } = this.#dom.card();
    if (inline !== null) {
      const node = this.#dom.element({ nodeId: Number(inline[1]) });
      return {
        text: engine.getAttribute(node, 'style') ?? '',
        apply: (text) => {
          calls.setInlineStyleText(node, text);
          return this.#inlineStyle(node);
        },
      };
    }
    const sheet = this.#sheet(styleSheetId);
    return {
      text: sheet.text,
      apply: (text, at) => {
        this.#write(sheet, text);
        // The engine answers the declarations of a rule only for an element
        // that matches it.
        return {
          styleSheetId,
          cssProperties: [],
          shorthandEntries: [],
          cssText: blockAround(text, at),
        };
      },
    };
  }

  #matched(node: number): ReturnType<typeof readMatchedStyles> {
    const fields = this.#dom.card().engine.matchedStyles(node);
    return fields === undefined
      ? { inline: [], rules: [] }
      : readMatchedStyles(fields);
  }

  #inlineStyle(node: number): CSSStyle {
    return {
      styleSheetId: `inline:${String(this.#dom.idOf(node))}`,
      cssProperties: this.#matched(node).inline.map(propertyOf),
      shorthandEntries: [],
      cssText: this.#dom.card().engine.getAttribute(node, 'style') ?? '',
    };
  }
}
