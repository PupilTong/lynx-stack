// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! Where each section of a container is placed: the one walk that decides the
//! URL of every lepus chunk, custom section and manifest path, the alias a bare
//! manifest name gets when the container has no root entry, and the URL of the
//! BTS boot, with the check that refuses two different bodies at one URL.
//!
//! `WebTemplate::function_body_table` places function bodies through it for a
//! runtime that answers its realms' loads from memory. It hands the walk a
//! function that writes the body of a section; the walk decides where it goes
//! and whether it may.
//!
//! Two placements at one URL are one when their bodies are equal (`PartialEq`
//! of the consumer's body type): the second is dropped and the first kept.

use std::collections::BTreeMap;

use url::Url;

use crate::bundle::function_body::{Chunk, bare, lepus_chunk, section_chunk};
use crate::bundle::section_url::{background_boot_url, bundle_path_url, named_chunk_url};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SectionConflict(pub(crate) Url);

impl std::fmt::Display for SectionConflict {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    write!(
      f,
      "two different sections of the container are placed at {}",
      self.0
    )
  }
}

impl std::error::Error for SectionConflict {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Section {
  Lepus,
  Custom,
  Manifest,
}

impl Section {
  pub(crate) fn chunk(self, name: &str) -> Chunk {
    match self {
      Self::Lepus => lepus_chunk(name),
      Self::Custom | Self::Manifest => section_chunk(name),
    }
  }
}

#[derive(Debug)]
pub(crate) struct Placement<B> {
  entries: BTreeMap<Url, B>,
}

impl<B> Default for Placement<B> {
  fn default() -> Self {
    Self {
      entries: BTreeMap::new(),
    }
  }
}

impl<B: Clone + PartialEq> Placement<B> {
  pub(crate) fn insert(&mut self, url: Url, body: B) -> Result<&B, SectionConflict> {
    if let Some(existing) = self.entries.get(&url) {
      return if *existing == body {
        Ok(&self.entries[&url])
      } else {
        Err(SectionConflict(url))
      };
    }
    Ok(self.entries.entry(url).or_insert(body))
  }

  pub(crate) fn lepus_code<'s>(
    &mut self,
    container: &Url,
    lepus_code: impl IntoIterator<Item = (&'s str, &'s str)>,
    mut write: impl FnMut(Section, &'s str, &'s str) -> B,
  ) -> Result<(), SectionConflict> {
    for (name, body) in lepus_code {
      self.insert(
        named_chunk_url(container, name),
        write(Section::Lepus, name, body),
      )?;
    }
    Ok(())
  }

  pub(crate) fn custom_sections<'s>(
    &mut self,
    container: &Url,
    custom_sections: Option<&'s serde_json::Value>,
    mut write: impl FnMut(Section, &'s str, &'s str) -> B,
  ) -> Result<(), SectionConflict> {
    if let Some(serde_json::Value::Object(sections)) = custom_sections {
      for (name, section) in sections {
        if let Some(content) = section.get("content").and_then(serde_json::Value::as_str) {
          self.insert(
            named_chunk_url(container, name),
            write(Section::Custom, name, content),
          )?;
        }
      }
    }
    Ok(())
  }

  pub(crate) fn manifest<'s>(
    &mut self,
    container: &Url,
    manifest: impl IntoIterator<Item = (&'s str, &'s str)>,
    has_entry: bool,
    mut write: impl FnMut(Section, &'s str, &'s str) -> B,
  ) -> Result<(), SectionConflict> {
    for (path, body) in manifest {
      let placed = self
        .insert(
          bundle_path_url(container, path),
          write(Section::Manifest, path, body),
        )?
        .clone();
      if !has_entry {
        let name = bare(path);
        if !name.is_empty() && !name.contains(['/', '.']) {
          self.insert(named_chunk_url(container, name), placed)?;
        }
      }
    }
    Ok(())
  }

  pub(crate) fn boot(&mut self, container: &Url, body: B) -> Result<Url, SectionConflict> {
    let boot = background_boot_url(container);
    self.insert(boot.clone(), body)?;
    Ok(boot)
  }

  pub(crate) fn into_entries(self) -> BTreeMap<Url, B> {
    self.entries
  }
}
