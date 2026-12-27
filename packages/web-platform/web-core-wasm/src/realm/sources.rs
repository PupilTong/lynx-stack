// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! What the engine holds of a card's scripts: every function body of
//! each decoded container under the URL its realm loads it by, and the text
//! of the main-thread boot.
//!
//! A synchronous load is answered from here or refused (no thread
//! waits on another), so a container has to be
//! installed before a script names a section of it. The card's own bundle is
//! the first container; `lynx.fetchBundle` installs the others, each under
//! the URL it was fetched from, with the text and the URLs a page's own
//! sections have. The main-thread half stays in the engine; the background
//! half is handed back once and sent to the BTS Worker, since that Worker
//! has no wasm and answers its own loads from memory. The host installs a URL
//! once (`ts/engine-realm/host/host.ts`), so nothing here is ever replaced and the
//! sections of every container share one map.
//!
//! Bytes that are no web bundle install nothing and are no error: the fetch
//! succeeded, and a load of a section under that URL finds none. A container's page
//! configuration and `StyleInfo` are not read: page policy is the card's,
//! and a fetched container's CSS applies when a script adopts one of its
//! named sheets.
//!
//! The boot text is `web_core_engine::lynx::page`'s `boot_module`, written with the bundle's page configuration, the screen the main thread
//! measured, the entry's URL and the BTS boot's URL.
//!
//! A style sheet is named by URL too: the bundle's own sheet, which the
//! engine mounted when it loaded the bundle, or a named sheet of any
//! container, kept here until a realm adopts it.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::bundle::section_url::{bundle_style_url, named_style_url};
use crate::bundle::{FunctionBodyTable, web};
use rustc_hash::FxHashMap;
use url::Url;
use web_core_engine::lynx::page::script::{BootModule, boot_module};
use web_core_engine::lynx::page::{PageConfig, PreparsedStyleSheet};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Screen {
  pub(crate) ratio: f32,
  pub(crate) width: f32,
  pub(crate) height: f32,
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum StyleSheetAt<'a> {
  Bundle,
  Named(&'a Arc<PreparsedStyleSheet>),
}

#[derive(Debug)]
pub(crate) struct CardSources {
  card: Url,
  config: PageConfig,
  main_thread: FxHashMap<String, String>,
  style_sheets: FxHashMap<String, Arc<PreparsedStyleSheet>>,
  background: Vec<(Url, String)>,
  entry: Option<Url>,
  background_entry: Option<Url>,
}

impl CardSources {
  #[must_use]
  pub(crate) fn new(
    card: Url,
    config: PageConfig,
    table: FunctionBodyTable,
    style_sheets: BTreeMap<String, Arc<PreparsedStyleSheet>>,
  ) -> Self {
    let container = card.clone();
    let mut sources = Self {
      card,
      config,
      main_thread: FxHashMap::default(),
      style_sheets: FxHashMap::default(),
      background: table.background,
      entry: table.entry,
      background_entry: table.background_entry,
    };
    sources.hold(&container, table.main_thread, style_sheets);
    sources
  }

  fn hold(
    &mut self,
    container: &Url,
    main_thread: Vec<(Url, String)>,
    style_sheets: BTreeMap<String, Arc<PreparsedStyleSheet>>,
  ) {
    self
      .main_thread
      .extend(main_thread.into_iter().map(|(at, body)| (at.into(), body)));
    self.style_sheets.extend(
      style_sheets
        .into_iter()
        .map(|(name, sheet)| (named_style_url(container, &name).into(), sheet)),
    );
  }

  pub(crate) fn install_container(
    &mut self,
    url: &Url,
    bytes: &[u8],
  ) -> Result<Vec<(Url, String)>, String> {
    if !web::looks_like_web_bundle(bytes) {
      return Ok(Vec::new());
    }
    let template =
      web::decode(bytes).map_err(|error| format!("{url} could not be decoded: {error}"))?;
    let table = template
      .function_body_table(url)
      .map_err(|conflict| conflict.to_string())?;
    self.hold(url, table.main_thread, template.named_style_sheets());
    Ok(table.background)
  }

  #[must_use]
  pub(crate) fn main_thread_body(&self, url: &str) -> Option<&str> {
    self.main_thread.get(url).map(String::as_str)
  }

  #[must_use]
  pub(crate) fn style_sheet_at(&self, url: &str) -> Option<StyleSheetAt<'_>> {
    if bundle_style_url(&self.card).as_str() == url {
      return Some(StyleSheetAt::Bundle);
    }
    self.style_sheets.get(url).map(StyleSheetAt::Named)
  }

  pub(crate) fn take_background(&mut self) -> Vec<(Url, String)> {
    std::mem::take(&mut self.background)
  }

  pub(crate) fn boot_text(&self, screen: Screen) -> Result<String, String> {
    let entry = self.entry.as_ref().ok_or_else(|| {
      format!(
        "the bundle at {} has no main-thread entry (`root`)",
        self.card
      )
    })?;
    Ok(boot_module(&BootModule {
      config: self.config,
      pixel_ratio: screen.ratio,
      pixel_width: screen.width,
      pixel_height: screen.height,
      entry: entry.as_str(),
      background_entry: self.background_entry.as_ref().map(Url::as_str),
    }))
  }
}
