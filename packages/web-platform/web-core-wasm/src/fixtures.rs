// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! The compiled cards of `web-core-wasm-fixtures`, for the tests.
//!
//! A test reads its card when it runs, so the crate's tests compile in a
//! checkout where the cards are not built, as `cargo clippy --tests` needs.

pub(crate) struct Fixture {
  pub(crate) page: &'static [u8],
}

pub(crate) fn fixture(name: &str) -> Fixture {
  let path = format!(
    "{}/../web-core-wasm-fixtures/dist/{name}/{name}.web-{name}.bundle",
    env!("CARGO_MANIFEST_DIR")
  );
  let page = std::fs::read(&path).unwrap_or_else(|error| {
    panic!(
      "{path}: {error}; build the cards with \
       `pnpm turbo build --filter @lynx-js/web-core-wasm-fixtures`"
    )
  });
  Fixture {
    page: Box::leak(page.into_boxed_slice()),
  }
}
