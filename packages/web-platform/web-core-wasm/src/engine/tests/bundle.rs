// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! `Engine::load_bundle` over the compiled `ReactLynx` fixtures.

use web_core_engine::lynx::page::PageConfig;

use super::{AHEM, Page, ROOT};
use crate::bundle::web::BundleSections;
use crate::engine::{BundleError, Engine, Viewport};
use crate::fixtures;

fn engine() -> Engine {
  Engine::new(
    Viewport {
      width: 300.0,
      height: 300.0,
      snap_ratio: 2.0,
      auto_height: false,
    },
    PageConfig::default(),
  )
}

#[test]
fn a_bundle_mounts_its_sheet_and_hands_back_its_scripts() {
  let mut page = Page::new("");
  let loaded = page
    .engine
    .load_bundle(&fixtures::sections("basic-class-selector"))
    .expect("a fixture bundle decodes");
  assert!(loaded.lepus_code["root"].contains("use strict"));
  assert!(!loaded.manifest.is_empty());
  assert!(
    loaded
      .custom_sections
      .is_some_and(|sections| sections.is_object())
  );
  assert_eq!(loaded.page_config, page.engine.page_config());

  let root = ROOT;
  let view = page.el(root, "view", "");
  page
    .engine
    .document_mut()
    .set_attribute(view, "class", "basic");
  let dump = page.flush().expect("the first screen");
  assert!(
    dump.contains("set-layout 1 x=0 y=0 w=100 h=100"),
    "the bundle's `.basic` rule sizes the view: {dump}"
  );
}

#[test]
fn fonts_registered_before_a_bundle_that_replaces_the_document_still_shape_its_text() {
  let mut page = Page::clipping("");
  let started = page.engine.page_config();
  page
    .engine
    .register_font("Ahem", &AHEM.to_vec().into())
    .expect("Ahem registers");
  page
    .engine
    .load_bundle(&fixtures::sections("basic-class-selector"))
    .expect("decodes");
  assert_ne!(
    started.default_overflow_visible,
    page.engine.page_config().default_overflow_visible,
    "the bundle's configuration selects another sheet"
  );
  let text = page.el(ROOT, "text", "font-size: 10px; position: absolute");
  page.text(text, "ab");
  let dump = page.flush().expect("the first screen");
  assert!(dump.contains("w=20 h=10"), "{dump}");
  assert!(dump.contains("set-loose-text 1 \"ab\""), "{dump}");
}

#[test]
fn every_fixture_bundle_loads() {
  for name in [
    "basic-bindtap",
    "basic-class-selector",
    "basic-mts-run-on-background",
    "basic-mts-run-on-main-thread",
    "basic-performance-large-css",
    "css-custom-sections",
  ] {
    let mut engine = engine();
    let loaded = engine
      .load_bundle(&fixtures::sections(name))
      .unwrap_or_else(|error| panic!("{name}: {error}"));
    assert!(!loaded.lepus_code.is_empty(), "{name}");
    assert!(
      engine.flush().is_some(),
      "{name}: the page root's first screen"
    );
  }
}

#[test]
fn named_sheets_wait_for_a_script_to_ask() {
  let mut engine = engine();
  let loaded = engine
    .load_bundle(&fixtures::sections("css-custom-sections"))
    .expect("decodes");
  let sheet = loaded
    .named_style_sheets
    .values()
    .next()
    .expect("a named sheet");
  engine.mount_style_sheet(sheet);
}

#[test]
fn a_bundle_loads_only_into_a_fresh_engine() {
  let mut engine = engine();
  assert!(engine.flush().is_some());
  assert!(matches!(
    engine.load_bundle(&fixtures::sections("basic-bindtap")),
    Err(BundleError::DocumentInUse)
  ));
  assert!(matches!(
    self::engine().load_bundle(&BundleSections {
      lepus_code: Some(b"no map".to_vec()),
      ..BundleSections::default()
    }),
    Err(BundleError::Decode(_))
  ));
}
