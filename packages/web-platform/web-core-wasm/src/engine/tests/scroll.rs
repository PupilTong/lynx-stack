// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! What a flush says of scrolling: `ScrollModel` is the main thread's record
//! of it, compared with the document after every flush of every test, and the
//! tests here pin the order of the ops and what a report does.
//!
//! `Engine::adopt_scroll_offset` plays a main thread that has applied
//! everything the engine sent before its report.

use std::collections::BTreeMap;

use web_core_engine::link::event::ListenerKinds;
use web_core_engine::link::scroll::ScrollBehavior;
use web_core_engine::link::{MethodCall, NodeId, Vector2D};
use web_core_engine::lynx::SCROLL_EVENT;

use super::super::Engine;
use super::super::scroll::ScrollReport;
use super::model::ModelNode;
use super::{Page, ROOT, TestDocument as _};
use crate::ops::ScrollOp;
use crate::ops::scroll::{Point, Sticky};

impl Engine {
  pub(super) fn adopt_scroll_offset(&mut self, id: u32, x: f32, y: f32, at_rest: bool) -> bool {
    let node = self.node_of(id).expect("a known number");
    self.adopt_scrolls(&[ScrollReport {
      id,
      offset: Vector2D::new(x, y),
      serial: self.document.pending_scroll_request(node),
      anchor_shift: self.document.scroll_anchor_shift(node),
      at_rest,
      ..ScrollReport::default()
    }])
  }
}

#[derive(Debug, Default)]
struct Tracked {
  shift: Point,
  circular: Option<(bool, f32)>,
}

#[derive(Debug, Default)]
pub(crate) struct ScrollModel {
  trackers: BTreeMap<u32, Tracked>,
  sticky: BTreeMap<u32, Sticky>,
  fold: BTreeMap<u32, u32>,
}

impl ScrollOp {
  pub(super) fn node(&self) -> u32 {
    match *self {
      Self::Shift { id, .. }
      | Self::Track { id, .. }
      | Self::SetCircular { id, .. }
      | Self::ScrollTo { id, .. }
      | Self::AutoScroll { id, .. }
      | Self::SetSticky { id, .. }
      | Self::ClearSticky { id }
      | Self::SetFoldSlot { slot: id, .. } => id,
    }
  }
}

impl ScrollModel {
  pub(super) fn apply(&mut self, op: ScrollOp, known: bool) {
    assert!(known, "an op of an unknown node: {op}");
    let id = op.node();
    match op {
      ScrollOp::Track { shift, .. } => {
        let tracked = Tracked {
          shift,
          circular: None,
        };
        self.trackers.insert(id, tracked);
      }
      ScrollOp::SetSticky { sticky, .. } => {
        self.sticky.insert(id, sticky);
      }
      ScrollOp::ClearSticky { .. } => {
        self.sticky.remove(&id).expect("a sticky box");
      }
      ScrollOp::SetFoldSlot { coordinator, .. } => match coordinator {
        Some(coordinator) => {
          self.fold.insert(id, coordinator);
        }
        None => {
          self.fold.remove(&id).expect("a fold slot");
        }
      },
      _ => {
        let tracked = self.trackers.get_mut(&id).expect("a tracked scroller");
        match op {
          ScrollOp::Shift { sum, .. } => tracked.shift = sum,
          ScrollOp::SetCircular {
            horizontal, period, ..
          } => tracked.circular = period.map(|period| (horizontal, period)),
          _ => {}
        }
      }
    }
  }

  pub(super) fn forget(&mut self, id: u32) {
    self.trackers.remove(&id);
    self.sticky.remove(&id);
    self.fold.remove(&id);
  }

  pub(super) fn assert_matches(&self, engine: &Engine, nodes: &BTreeMap<u32, ModelNode>) {
    let document = engine.document();
    for (id, node) in nodes {
      let element = engine.node_of(*id).expect("live");
      if !document.has_layout_box(element) {
        continue;
      }
      let extent = node
        .layout
        .is_some_and(|(_, placement)| placement.scroll_extent.is_some());
      let tracked = self.trackers.get(id);
      assert!(!extent || tracked.is_some(), "scroller {id} is tracked");
      if let Some(tracked) = tracked.filter(|_| extent) {
        let sum = document.scroll_anchor_shift(element);
        assert_eq!((tracked.shift.x, tracked.shift.y), (sum.x, sum.y));
        let period = document.scroll_box(element).expect("a scroller");
        let (x, y) = period.wrap_period();
        assert_eq!(tracked.circular.map(|(_, period)| period), x.or(y));
      }
      assert_eq!(
        self.sticky.contains_key(id),
        document.sticky_box(element).is_some(),
        "sticky {id}"
      );
    }
  }
}

const COLUMN: &str = "display: flex; flex-direction: column; overflow: scroll; \
                      width: 100px; height: 100px";

fn row(height: u32) -> String {
  format!("height: {height}px; flex-shrink: 0")
}

fn scroll_lines(dump: &str) -> Vec<&str> {
  const NAMES: [&str; 8] = [
    "scroll-shift",
    "track-scroller",
    "set-circular",
    "scroll-to",
    "auto-scroll",
    "set-sticky",
    "clear-sticky",
    "set-fold-slot",
  ];
  dump
    .lines()
    .filter(|line| NAMES.iter().any(|name| line.starts_with(name)))
    .collect()
}

#[test]
#[expect(clippy::float_cmp, reason = "the expected values are exact")]
fn a_correction_is_the_first_op_and_is_taken_back_by_no_older_report() {
  let mut page = Page::new("");
  let scroller = page.el(ROOT, "view", COLUMN);
  let rows: Vec<NodeId> = (0..6)
    .map(|_| page.el(scroller, "view", &row(50)))
    .collect();
  let first = page.flush().expect("the first screen");
  assert_eq!(scroll_lines(&first), ["track-scroller 1 at=0,0 shift=0,0"]);
  page.engine.adopt_scroll_offset(1, 0.0, 120.0, true);
  page.expect("none");
  page.engine.document_mut().write_style(rows[0], &row(80));
  let dump = page.flush().expect("a row grew");
  assert_eq!(dump.lines().nth(1), Some("scroll-shift 1 0,30"), "{dump}");
  assert_eq!(scroll_lines(&dump).len(), 1);
  let offset = |page: &Page| page.engine.document().scroll_offset(scroller).y;
  assert_eq!(offset(&page), 150.0);
  let late = ScrollReport {
    id: 1,
    offset: Vector2D::new(0.0, 125.0),
    ..ScrollReport::default()
  };
  page.engine.adopt_scrolls(&[late]);
  assert_eq!(offset(&page), 155.0);
  page.expect("none");
}

#[test]
#[expect(clippy::float_cmp, reason = "the expected values are exact")]
fn a_request_is_sent_once_and_holds_until_its_serial_comes_back() {
  let mut page = Page::new("");
  let scroller = page.el(ROOT, "view", COLUMN);
  page.el(scroller, "view", &row(500));
  page.flush();
  page
    .engine
    .open_listener(scroller, SCROLL_EVENT, ListenerKinds::from_bits(1));
  page.flush();
  let document = page.engine.document_mut();
  document.scroll_to_with(scroller, Vector2D::new(0.0, 900.0), ScrollBehavior::Instant);
  let dump = page.flush().expect("a request");
  let [sent] = scroll_lines(&dump)[..] else {
    panic!("{dump}")
  };
  assert!(sent.starts_with("scroll-to 1 #"), "{sent}");
  assert!(sent.ends_with(" 0,400"), "{sent}");
  assert_eq!(
    page.engine.components().events.take().len(),
    1,
    "an instant scroll is heard at once"
  );
  page.expect("none");
  let report = |offset, serial| ScrollReport {
    id: 1,
    offset: Vector2D::new(0.0, offset),
    serial,
    at_rest: true,
    ..ScrollReport::default()
  };
  let pending = page.engine.document().pending_scroll_request(scroller);
  assert!(page.engine.adopt_scrolls(&[report(10.0, None)]));
  assert_eq!(page.engine.document().scroll_offset(scroller).y, 400.0);
  assert!(page.engine.adopt_scrolls(&[report(400.0, pending)]));
  assert_eq!(
    page.engine.document().pending_scroll_request(scroller),
    None
  );
  let document = page.engine.document_mut();
  document.auto_scroll(scroller, -60.0, false, true);
  let dump = page.flush().expect("a run");
  assert!(dump.contains(" -60 stops"), "{dump}");
  assert!(
    page
      .engine
      .document()
      .pending_auto_scroll(scroller)
      .is_some()
  );
  let pending = page.engine.document().pending_auto_scroll(scroller);
  let serial = pending.map(|run| run.serial);
  page.engine.adopt_scrolls(&[report(390.0, serial)]);
  assert!(
    page
      .engine
      .document()
      .pending_auto_scroll(scroller)
      .is_none()
  );
}

#[test]
fn a_list_scroll_is_sent_again_where_its_cell_moved_until_the_user_takes_over() {
  let mut page = Page::new("");
  let list = page.el(ROOT, "list", "width: 100px; height: 100px");
  let cells: Vec<NodeId> = (0..20)
    .map(|_| page.el(list, "list-item", "height: 50px"))
    .collect();
  page.flush();
  page.engine.document_mut().invoke_element_method(
    list,
    MethodCall {
      name: "scrollToPosition",
      params: r#"{"position":10,"smooth":true}"#,
    },
  );
  let resize = |page: &mut Page, height: u32| {
    let style = format!("height: {height}px");
    page.engine.document_mut().write_style(cells[0], &style);
    page.flush().expect("the cell's boxes")
  };
  let dump = resize(&mut page, 80);
  let call = page
    .engine
    .document()
    .scroll_request(list)
    .and_then(|request| request.continues)
    .expect("a re-aim");
  let sent = scroll_lines(&dump).join("\n");
  assert!(
    sent.ends_with(&format!(" 0,530 smooth continues=#{call}")),
    "{sent}"
  );
  let serial = page.engine.document().pending_scroll_request(list);
  page.engine.adopt_scrolls(&[ScrollReport {
    id: 1,
    serial,
    taken_over: serial,
    ..ScrollReport::default()
  }]);
  let dump = resize(&mut page, 90);
  assert!(!dump.contains("scroll-to"), "{dump}");
}

#[test]
fn an_initial_target_is_a_request_of_the_first_screen() {
  let mut page = Page::new("");
  let scroller = page.el(ROOT, "view", COLUMN);
  page.el(scroller, "view", &row(150));
  page.el(
    scroller,
    "view",
    "height: 300px; flex-shrink: 0; scroll-initial-target: nearest",
  );
  let dump = page.flush().expect("the first screen");
  let lines = scroll_lines(&dump);
  assert_eq!(lines[0], "track-scroller 1 at=0,150 shift=0,0", "{dump}");
  assert!(lines[1].ends_with(" 0,150"), "{dump}");
}

#[test]
fn a_sticky_box_is_sent_after_its_place_and_released_before_it() {
  let mut page = Page::new("");
  let scroller = page.el(ROOT, "view", COLUMN);
  let sticky = page.el(
    scroller,
    "view",
    "position: sticky; top: 0; height: 20px; flex-shrink: 0",
  );
  let rest = page.el(scroller, "view", &row(500));
  let dump = page.flush().expect("the first screen");
  let at = |start: &str| dump.lines().position(|line| line.starts_with(start));
  assert!(at("set-layout 2 ") < at("set-sticky 2 "), "{dump}");
  assert!(dump.contains("set-sticky 2 top=0 box=0,0,100,20 in=0,0,100,520"));
  page.engine.document_mut().write_style(rest, &row(600));
  let dump = page.flush().expect("the content grew");
  assert_eq!(
    scroll_lines(&dump),
    ["set-sticky 2 top=0 box=0,0,100,20 in=0,0,100,620"]
  );
  page
    .engine
    .document_mut()
    .write_style(sticky, "height: 20px; flex-shrink: 0");
  let dump = page.flush().expect("it sticks no longer");
  let at = |start: &str| dump.lines().position(|line| line.starts_with(start));
  assert!(at("clear-sticky 2") < at("set-layout 2 "), "{dump}");
}

#[test]
fn a_fold_slot_names_its_coordinator_while_that_scrolls() {
  let mut page = Page::new("");
  let fold = page.el(ROOT, "x-foldview-ng", "width: 100px; height: 100px");
  page.el(fold, "x-foldview-header-ng", "height: 40px");
  let slot = page.el(fold, "x-foldview-slot-ng", "");
  let dump = page.flush().expect("the first screen");
  let wire = |page: &Page, id| page.engine.wire_id(id).expect("numbered");
  let (slot, coordinator) = (wire(&page, slot), wire(&page, fold));
  assert!(
    dump.contains(&format!("set-fold-slot {slot} {coordinator}")),
    "{dump}"
  );
  page
    .engine
    .document_mut()
    .set_attribute(fold, "enable-scroll", "false");
  let dump = page.flush().expect("it scrolls no longer");
  assert!(
    dump.contains(&format!("set-fold-slot {slot} none")),
    "{dump}"
  );
}

#[test]
fn a_circular_swiper_sends_its_period() {
  let mut page = Page::new("");
  let swiper = page.el(ROOT, "x-swiper", "width: 100px; height: 50px");
  for _ in 0..3 {
    page.el(swiper, "x-swiper-item", "");
  }
  page
    .engine
    .document_mut()
    .set_attribute(swiper, "circular", "true");
  let dump = page.flush().expect("the first screen");
  assert!(dump.contains(" x 300"), "{dump}");
  page
    .engine
    .document_mut()
    .set_attribute(swiper, "circular", "false");
  let dump = page.flush().expect("no longer");
  assert!(
    dump.contains("set-circular") && dump.contains(" none"),
    "{dump}"
  );
}
