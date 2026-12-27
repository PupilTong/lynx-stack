// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.
//
// The module `scripts/build-programs.ts` writes from `card.ts`: that program
// as one function of its global.

declare module 'web-core-wasm:card' {
  export function evaluateCard(globalThis: object): typeof import('./card.ts');
}
