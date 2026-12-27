// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

// The scrolling properties the engine's scroll code reads, to decide whether a
// scroll is passed on to an ancestor and where it snaps: css-overscroll-1's
// `overscroll-behavior` and css-scroll-snap-1 (both W3C extensions beyond
// Lynx's own property index).

use stylo::context::QuirksMode;
use stylo::properties::declaration_block::parse_one_declaration_into;
use stylo::properties::{LonghandId, PropertyDeclarationId, PropertyId, SourcePropertyDeclaration};
use stylo::stylesheets::{CssRuleType, Origin, UrlExtraData};
use stylo_traits::ParsingMode;

fn url_data() -> UrlExtraData {
  UrlExtraData::from(::url::Url::parse("https://example.com/").unwrap())
}

fn parse_declaration(name: &str, value: &str) -> Result<SourcePropertyDeclaration, ()> {
  let url_data = url_data();
  let id = PropertyId::parse_enabled_for_all_content(name).map_err(|_| ())?;
  let mut declarations = SourcePropertyDeclaration::default();
  parse_one_declaration_into(
    &mut declarations,
    id,
    value,
    Origin::Author,
    &url_data,
    None,
    ParsingMode::DEFAULT,
    QuirksMode::NoQuirks,
    CssRuleType::Style,
  )?;
  Ok(declarations)
}

fn longhand_ids(name: &str, value: &str) -> Vec<LonghandId> {
  parse_declaration(name, value)
    .unwrap()
    .declarations
    .iter()
    .map(|declaration| match declaration.id() {
      PropertyDeclarationId::Longhand(id) => id,
      PropertyDeclarationId::Custom(_) => panic!("{name} is not a custom property"),
    })
    .collect()
}

fn assert_rejects(name: &str, value: &str) {
  assert!(
    parse_declaration(name, value).is_err(),
    "`{name}: {value}` must not parse"
  );
}

#[test]
fn overscroll_behavior_longhands_parse_the_standard_keywords_contain_bounce_and_circular() {
  for value in ["auto", "contain", "none", "contain-bounce", "circular"] {
    assert_eq!(
      longhand_ids("overscroll-behavior-x", value),
      [LonghandId::OverscrollBehaviorX]
    );
    assert_eq!(
      longhand_ids("overscroll-behavior-y", value),
      [LonghandId::OverscrollBehaviorY]
    );
  }
  assert_rejects("overscroll-behavior-x", "scroll");
  assert_rejects("overscroll-behavior-y", "nearest");
  assert_rejects("overscroll-behavior-y", "bounce");
  assert_rejects("overscroll-behavior-x", "circle");
  assert_rejects("overscroll-behavior-y", "loop");
}

#[test]
fn overscroll_behavior_shorthand_takes_contain_bounce_per_axis() {
  let ids = longhand_ids("overscroll-behavior", "contain-bounce");
  assert_eq!(ids.len(), 2);
  assert!(ids.contains(&LonghandId::OverscrollBehaviorX));
  assert!(ids.contains(&LonghandId::OverscrollBehaviorY));

  let ids = longhand_ids("overscroll-behavior", "auto contain-bounce");
  assert_eq!(ids.len(), 2);
}

#[test]
fn overscroll_behavior_shorthand_takes_circular_per_axis() {
  let ids = longhand_ids("overscroll-behavior", "circular");
  assert_eq!(ids.len(), 2);
  assert!(ids.contains(&LonghandId::OverscrollBehaviorX));
  assert!(ids.contains(&LonghandId::OverscrollBehaviorY));

  let ids = longhand_ids("overscroll-behavior", "contain-bounce circular");
  assert_eq!(ids.len(), 2);
  let ids = longhand_ids("overscroll-behavior", "auto circular");
  assert_eq!(ids.len(), 2);
  assert_rejects("overscroll-behavior", "circle");
  assert_rejects("overscroll-behavior", "loop");
}

#[test]
fn overscroll_behavior_shorthand_expands_to_the_physical_pair() {
  let ids = longhand_ids("overscroll-behavior", "contain");
  assert_eq!(ids.len(), 2);
  assert!(ids.contains(&LonghandId::OverscrollBehaviorX));
  assert!(ids.contains(&LonghandId::OverscrollBehaviorY));

  let ids = longhand_ids("overscroll-behavior", "auto none");
  assert_eq!(ids.len(), 2);
  assert_rejects("overscroll-behavior", "contain contain contain");
}

#[test]
fn the_logical_overscroll_behavior_pair_stays_out_of_author_reach() {
  // Compiled so the logical group stays balanced, never author-facing:
  // Lynx has no writing-mode-relative scrolling surface to hang it on.
  assert!(PropertyId::parse_enabled_for_all_content("overscroll-behavior-block").is_err());
  assert!(PropertyId::parse_enabled_for_all_content("overscroll-behavior-inline").is_err());
}

#[test]
fn scroll_snap_type_parses_axis_and_strictness() {
  for value in [
    "none",
    "x",
    "y",
    "block",
    "inline",
    "both",
    "y mandatory",
    "x proximity",
  ] {
    assert_eq!(
      longhand_ids("scroll-snap-type", value),
      [LonghandId::ScrollSnapType]
    );
  }
  assert_rejects("scroll-snap-type", "mandatory");
  assert_rejects("scroll-snap-type", "y always");
}

#[test]
fn scroll_snap_align_and_stop_parse_their_keywords() {
  for value in ["none", "start", "end", "center", "start end", "center none"] {
    assert_eq!(
      longhand_ids("scroll-snap-align", value),
      [LonghandId::ScrollSnapAlign]
    );
  }
  assert_rejects("scroll-snap-align", "middle");
  assert_rejects("scroll-snap-align", "start end center");
  for value in ["normal", "always"] {
    assert_eq!(
      longhand_ids("scroll-snap-stop", value),
      [LonghandId::ScrollSnapStop]
    );
  }
  assert_rejects("scroll-snap-stop", "never");
}

#[test]
fn scroll_margin_and_padding_shorthands_expand_to_the_physical_sides() {
  let ids = longhand_ids("scroll-margin", "10px 20px");
  assert_eq!(ids.len(), 4);
  assert!(ids.contains(&LonghandId::ScrollMarginTop));
  assert!(ids.contains(&LonghandId::ScrollMarginLeft));
  assert_rejects("scroll-margin", "10%");

  let ids = longhand_ids("scroll-padding", "auto 10% 5px");
  assert_eq!(ids.len(), 4);
  assert!(ids.contains(&LonghandId::ScrollPaddingBottom));
  assert!(ids.contains(&LonghandId::ScrollPaddingRight));
  assert_rejects("scroll-padding", "-5px");
  assert!(PropertyId::parse_enabled_for_all_content("scroll-margin-block").is_err());
  assert!(PropertyId::parse_enabled_for_all_content("scroll-padding-inline-start").is_err());
}

#[test]
fn scroll_initial_target_parses_none_and_nearest_only() {
  for value in ["none", "nearest"] {
    assert_eq!(
      longhand_ids("scroll-initial-target", value),
      [LonghandId::ScrollInitialTarget]
    );
  }
  assert_rejects("scroll-initial-target", "auto");
  assert_rejects("scroll-initial-target", "start");
}
