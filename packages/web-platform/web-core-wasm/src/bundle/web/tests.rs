// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! Tests decoding real `.web.bundle` files produced by the package
//! `web-core-wasm-fixtures`.

use super::style_info::{RuleKind, Selector, StyleInfo};
use super::{DecodeError, MAGIC_0, MAGIC_1, SectionLabel, decode};
use crate::fixtures;

#[test]
fn decodes_card_with_css() {
  let template = decode(fixtures::fixture("basic-class-selector").page).unwrap();

  assert_eq!(template.config["cardType"], "react");
  assert_ne!(
    template.config.get("isLazy").and_then(|flag| flag.as_str()),
    Some("true")
  );
  assert_eq!(template.config["enableFiberArch"], "true");

  let root = &template.lepus_code["root"];
  assert!(root.contains("use strict"), "lepus root should be JS text");

  assert!(!template.manifest.is_empty());
  assert!(
    template
      .manifest
      .keys()
      .any(|k| std::path::Path::new(k).extension() == Some("js".as_ref())),
    "manifest keys should be JS paths, got {:?}",
    template.manifest.keys().collect::<Vec<_>>()
  );

  assert!(template.custom_sections.as_ref().unwrap().is_object());

  let style_info = template.style_info.as_ref().unwrap();
  assert_eq!(style_info.css_id_to_style_sheet.len(), 1);
  let sheet = &style_info.css_id_to_style_sheet[&0];
  assert_eq!(sheet.imports, [] as [i32; 0]);
  assert_eq!(sheet.rules.len(), 1);
  let rule = &sheet.rules[0];
  assert_eq!(rule.kind, RuleKind::Style);
  assert_eq!(rule.children.len(), 0);
  let selectors: Vec<String> = rule
    .prelude
    .selectors
    .iter()
    .map(Selector::to_css_string)
    .collect();
  assert_eq!(selectors, [".basic"]);
  let declarations: Vec<String> = rule
    .declaration_block
    .declarations
    .iter()
    .map(|d| format!("{}:{}", d.property.name(), d.value_text()))
    .collect();
  assert_eq!(
    declarations,
    ["background-color:pink", "height:100px", "width:100px"]
  );
  assert!(
    rule
      .declaration_block
      .declarations
      .iter()
      .all(|d| !d.is_important),
    "Lynx never emits !important"
  );
}

#[test]
fn decodes_card_with_empty_style_info() {
  let template = decode(fixtures::fixture("basic-bindtap").page).unwrap();

  assert_eq!(template.config["cardType"], "react");
  assert_ne!(
    template.config.get("isLazy").and_then(|flag| flag.as_str()),
    Some("true")
  );
  assert!(template.lepus_code.contains_key("root"));

  let style_info = template.style_info.as_ref().unwrap();
  assert!(style_info.css_id_to_style_sheet.is_empty());
}

#[test]
fn decodes_large_style_info() {
  let template = decode(fixtures::fixture("basic-performance-large-css").page).unwrap();

  let style_info = template.style_info.as_ref().unwrap();
  let rule_count: usize = style_info
    .css_id_to_style_sheet
    .values()
    .map(|sheet| sheet.rules.len())
    .sum();
  assert!(
    rule_count > 100,
    "expected a large stylesheet, got {rule_count} rules"
  );

  for sheet in style_info.css_id_to_style_sheet.values() {
    for rule in &sheet.rules {
      for declaration in &rule.declaration_block.declarations {
        assert_ne!(declaration.property.name(), "");
        assert_ne!(declaration.value_text(), "");
      }
    }
  }
}

#[test]
fn rejects_bad_magic() {
  let err = decode(b"NOTABUNDLE__????").unwrap_err();
  assert!(matches!(err, DecodeError::BadMagic { .. }), "{err}");
}

#[test]
fn rejects_future_version() {
  let mut bytes = Vec::new();
  bytes.extend_from_slice(&MAGIC_0.to_le_bytes());
  bytes.extend_from_slice(&MAGIC_1.to_le_bytes());
  bytes.extend_from_slice(&2u32.to_le_bytes());
  let err = decode(&bytes).unwrap_err();
  assert!(matches!(err, DecodeError::UnsupportedVersion(2)), "{err}");
}

#[test]
fn rejects_truncated_section() {
  let bundle = fixtures::fixture("basic-class-selector").page;
  let err = decode(&bundle[..bundle.len() - 100]).unwrap_err();
  assert!(matches!(err, DecodeError::UnexpectedEof { .. }), "{err}");
}

#[test]
fn rejects_unknown_section_label() {
  let mut bytes = Vec::new();
  bytes.extend_from_slice(&MAGIC_0.to_le_bytes());
  bytes.extend_from_slice(&MAGIC_1.to_le_bytes());
  bytes.extend_from_slice(&1u32.to_le_bytes());
  bytes.extend_from_slice(&99u32.to_le_bytes());
  bytes.extend_from_slice(&0u32.to_le_bytes());
  let err = decode(&bytes).unwrap_err();
  assert!(matches!(err, DecodeError::UnknownSection(99)), "{err}");
}

fn section_rules(style_info: &StyleInfo) -> Vec<(String, Vec<String>)> {
  assert_eq!(
    style_info
      .css_id_to_style_sheet
      .keys()
      .copied()
      .collect::<Vec<_>>(),
    [0],
    "a CSS custom section is one sheet under css id 0"
  );
  style_info.css_id_to_style_sheet[&0]
    .rules
    .iter()
    .map(|rule| {
      (
        rule
          .prelude
          .selectors
          .iter()
          .map(Selector::to_css_string)
          .collect::<Vec<_>>()
          .join(","),
        rule
          .declaration_block
          .declarations
          .iter()
          .map(|d| format!("{}:{}", d.property.name(), d.value_text()))
          .collect(),
      )
    })
    .collect()
}

#[test]
fn decodes_css_custom_sections_into_the_style_info_map() {
  let template = decode(fixtures::fixture("css-custom-sections").page).unwrap();

  assert_eq!(
    template
      .custom_sections_style_info
      .keys()
      .map(String::as_str)
      .collect::<Vec<_>>(),
    ["A &/中", "CSS"]
  );
  assert_eq!(
    section_rules(&template.custom_sections_style_info["CSS"]),
    [(
      ".from-css-section".to_owned(),
      vec!["width:80px".to_owned(), "background-color:blue".to_owned()]
    )]
  );
  assert_eq!(
    section_rules(&template.custom_sections_style_info["A &/中"]),
    [(
      ".from-named-section".to_owned(),
      vec![
        "height:40px".to_owned(),
        "background-color:green".to_owned()
      ]
    )]
  );

  let sections = template
    .custom_sections
    .as_ref()
    .unwrap()
    .as_object()
    .unwrap();
  assert!(
    sections
      .values()
      .all(|section| section.get("encoding").and_then(|e| e.as_str()) != Some("CSS")),
    "a CSS section is no longer JSON: {sections:?}"
  );
  let style_info = template.style_info.as_ref().unwrap();
  let selectors: Vec<String> = style_info.css_id_to_style_sheet[&0].rules[0]
    .prelude
    .selectors
    .iter()
    .map(Selector::to_css_string)
    .collect();
  assert_eq!(selectors, [".page"]);
}

#[test]
fn rejects_a_corrupt_custom_sections_style_info_section() {
  let mut bytes = fixtures::fixture("css-custom-sections").page.to_vec();
  let mut offset = 12;
  let (start, len) = loop {
    let label = u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap());
    let len = u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()) as usize;
    if label == SectionLabel::CustomSectionsStyleInfo as u32 {
      break (offset + 8, len);
    }
    offset += 8 + len;
  };
  bytes[start + len - 16..start + len].fill(0xFF);
  let err = decode(&bytes).unwrap_err();
  assert!(
    matches!(err, DecodeError::CustomSectionsStyleInfo(_)),
    "{err}"
  );
}

#[test]
fn a_page_flag_is_on_only_for_the_string_true() {
  let template = super::WebTemplate {
    config: serde_json::from_str(
      r#"{
                "enableCSSSelector": "true",
                "defaultDisplayLinear": "false",
                "enableCSSInheritance": "TRUE",
                "enableJSDataProcessor": true,
                "cardType": "react"
            }"#,
    )
    .expect("a JSON object"),
    ..super::WebTemplate::default()
  };
  assert_eq!(
    template.page_config(),
    web_core_engine::lynx::page::PageConfig {
      default_display_linear: false,
      default_overflow_visible: false,
      enable_css_selector: true,
      enable_js_data_processor: false,
      enable_css_inheritance: false,
    }
  );
}
