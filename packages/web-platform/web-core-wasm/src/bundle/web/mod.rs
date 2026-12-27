// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! Decoder for the Lynx **web** binary template (`.web.bundle`).
//!
//! The sections are read in file order and the style sections decoded after
//! the walk, so a bundle whose container is broken is refused for that. A
//! later section of a label replaces an earlier one. Element templates are
//! skipped, and a section of module bytecode is refused: the browser's engine
//! runs source text.

pub(crate) mod css_property;
mod error;
mod reader;
mod sections;
pub(crate) mod style_info;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::sync::Arc;

pub(crate) use error::DecodeError;
use reader::Reader;
use serde_json::{Map, Value};
use style_info::StyleInfo;
use web_core_engine::lynx::page::{PageConfig, PreparsedStyleSheet};

const MAGIC_0: u32 = 0x4152_4453;
const MAGIC_1: u32 = 0x464F_5257;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u32)]
enum SectionLabel {
  Manifest = 1,
  StyleInfo = 2,
  LepusCode = 3,
  CustomSections = 4,
  ElementTemplates = 5,
  Configurations = 6,
  CustomSectionsStyleInfo = 7,
  ModuleBytecode = 8,
}

impl SectionLabel {
  const fn of(label: u32) -> Option<Self> {
    Some(match label {
      1 => Self::Manifest,
      2 => Self::StyleInfo,
      3 => Self::LepusCode,
      4 => Self::CustomSections,
      5 => Self::ElementTemplates,
      6 => Self::Configurations,
      7 => Self::CustomSectionsStyleInfo,
      8 => Self::ModuleBytecode,
      _ => return None,
    })
  }
}

fn read_header(reader: &mut Reader<'_>) -> Result<(), DecodeError> {
  let magic0 = reader.read_u32()?;
  let magic1 = reader.read_u32()?;
  if magic0 != MAGIC_0 || magic1 != MAGIC_1 {
    return Err(DecodeError::BadMagic { magic0, magic1 });
  }
  let version = reader.read_u32()?;
  if version > 1 {
    return Err(DecodeError::UnsupportedVersion(version));
  }
  Ok(())
}

fn read_section<'a>(reader: &mut Reader<'a>) -> Result<(u32, &'a [u8]), DecodeError> {
  let label = reader.read_u32()?;
  let length = reader.read_u32()? as usize;
  Ok((label, reader.read_bytes(length)?))
}

fn read_config(content: &[u8]) -> Result<Map<String, Value>, DecodeError> {
  const SECTION: &str = "Configurations";
  match sections::decode_utf16_json(content, SECTION)? {
    Value::Object(map) => Ok(map),
    _ => Err(DecodeError::InvalidSection {
      section: SECTION,
      reason: "expected a JSON object".to_owned(),
    }),
  }
}

#[derive(Debug, Default)]
#[non_exhaustive]
pub(crate) struct WebTemplate {
  pub(crate) config: Map<String, Value>,
  pub lepus_code: BTreeMap<String, String>,
  pub manifest: BTreeMap<String, String>,
  pub custom_sections: Option<Value>,
  pub(crate) style_info: Option<StyleInfo>,
  pub(crate) custom_sections_style_info: BTreeMap<String, StyleInfo>,
}

impl WebTemplate {
  #[must_use]
  pub(crate) fn page_config(&self) -> PageConfig {
    let on = |key: &str| self.config.get(key).and_then(Value::as_str) == Some("true");
    PageConfig {
      default_display_linear: on("defaultDisplayLinear"),
      default_overflow_visible: on("defaultOverflowVisible"),
      enable_css_selector: on("enableCSSSelector"),
      enable_js_data_processor: on("enableJSDataProcessor"),
      enable_css_inheritance: on("enableCSSInheritance"),
    }
  }

  #[must_use]
  pub(crate) fn style_sheet(&self) -> Option<PreparsedStyleSheet> {
    self
      .style_info
      .as_ref()
      .map(crate::bundle::lower_style::to_preparsed_style_sheet)
  }

  #[must_use]
  pub(crate) fn named_style_sheets(&self) -> BTreeMap<String, Arc<PreparsedStyleSheet>> {
    crate::bundle::custom_style::named_style_sheets(
      self.custom_sections.as_ref(),
      &self.custom_sections_style_info,
    )
  }
}

pub(crate) fn decode(bytes: &[u8]) -> Result<WebTemplate, DecodeError> {
  let mut reader = Reader::new(bytes);
  read_header(&mut reader)?;

  let mut template = WebTemplate::default();
  let mut style_info = None;
  let mut custom_sections_style_info = None;
  while !reader.is_empty() {
    let (label, content) = read_section(&mut reader)?;
    match SectionLabel::of(label) {
      Some(SectionLabel::Configurations) => template.config = read_config(content)?,
      Some(SectionLabel::LepusCode) => {
        template.lepus_code = sections::decode_string_map(content, "LepusCode")?;
      }
      Some(SectionLabel::Manifest) => {
        template.manifest = sections::decode_string_map(content, "Manifest")?;
      }
      Some(SectionLabel::CustomSections) => {
        template.custom_sections = Some(sections::decode_utf16_json(content, "CustomSections")?);
      }
      Some(SectionLabel::StyleInfo) => style_info = Some(content),
      Some(SectionLabel::CustomSectionsStyleInfo) => {
        custom_sections_style_info = Some(content);
      }
      Some(SectionLabel::ElementTemplates) => {}
      Some(SectionLabel::ModuleBytecode) => return Err(DecodeError::ModuleBytecodeRefused),
      None => return Err(DecodeError::UnknownSection(label)),
    }
  }
  template.style_info = style_info.map(style_info::decode_style_info).transpose()?;
  if let Some(bytes) = custom_sections_style_info {
    template.custom_sections_style_info = style_info::decode_style_info_map(bytes)?
      .name_to_style_info
      .into_iter()
      .collect();
  }
  Ok(template)
}

#[must_use]
pub(crate) fn looks_like_web_bundle(bytes: &[u8]) -> bool {
  let Some(header) = bytes.get(..8) else {
    return false;
  };
  let magic0 = u32::from_le_bytes(header[..4].try_into().expect("four-byte web magic"));
  let magic1 = u32::from_le_bytes(header[4..].try_into().expect("four-byte web magic"));
  magic0 == MAGIC_0 && magic1 == MAGIC_1
}
