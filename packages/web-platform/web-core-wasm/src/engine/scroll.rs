// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! What the engine tells the main thread about the scroll containers, the
//! sticky boxes and the fold pairs of the page, and what it hears back
//! (`docs/ui-ops.md`, "Scrolling").
//!
//! The browser owns every offset. The engine's scroll requests, auto-scrolls
//! and anchor corrections stay pending in the document until a report names their serial, and the
//! components decide what a report means (`Components::adopt_scroll`).
//! `SentScrolls` keeps what was sent of each, so a flush sends a thing once.
//!
//! A report is of the layout of the last flush. The main thread reads the
//! offsets in an animation frame and the engine adopts them in the task of that
//! frame, and every flush sent earlier was applied in the task that sent it.
//!
//! Three places in a flush, because an op is applied where it stands: the
//! anchor corrections go first, while the main thread still has the offset
//! of the boxes the page showed; a box that sticks no longer is released
//! before `SetLayout` places it again; everything else needs the boxes in
//! place and goes last.
//!
//! No report names a change of a sticky box's containing block or of a
//! scroller's period, so the known ones are read again in every flush and
//! compared. There are few of each, and new ones are looked for only among
//! the nodes the flush created, revealed or restyled.

use std::num::NonZeroU64;

use rustc_hash::FxHashMap;
use smallvec::SmallVec;
use web_core_engine::link::layout::StickyBox;
use web_core_engine::link::scroll::ScrollBehavior;
use web_core_engine::link::{Node, NodeId, Rect, Vector2D};
use web_core_engine::lynx::{
  AdoptedScroll, HeardScrolls, SCROLL_COORDINATOR_SLOT_TAG, SCROLL_COORDINATOR_TAG,
  SCROLL_END_EVENT, SCROLL_EVENT, X_FOLDVIEW_SLOT_TAG, X_FOLDVIEW_TAG,
};

use super::Engine;
use super::platform::Reconciled;
use crate::ops::ScrollOp;
use crate::ops::scroll::{Frame, Point, Sticky};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct ScrollReport {
  pub(crate) id: u32,
  pub(crate) offset: Vector2D<f32>,
  pub(crate) reach: Vector2D<f32>,
  pub(crate) serial: Option<NonZeroU64>,
  pub(crate) taken_over: Option<NonZeroU64>,
  pub(crate) anchor_shift: Vector2D<f32>,
  pub(crate) at_rest: bool,
}

#[derive(Debug, Default)]
struct SentScroller {
  shift: Vector2D<f32>,
  circular: Option<(bool, f32)>,
  request: Option<NonZeroU64>,
  auto_scroll: Option<NonZeroU64>,
}

#[derive(Debug, Default)]
pub(crate) struct SentScrolls {
  scrollers: FxHashMap<NodeId, SentScroller>,
  sticky: FxHashMap<NodeId, Option<Sticky>>,
  fold_slots: FxHashMap<NodeId, Option<NodeId>>,
}

fn point(vector: Vector2D<f32>) -> Point {
  Point {
    x: vector.x,
    y: vector.y,
  }
}

fn frame(rect: Rect<f32>) -> Frame {
  Frame {
    x: rect.origin.x,
    y: rect.origin.y,
    width: rect.size.width,
    height: rect.size.height,
  }
}

fn sticky(sticky: &StickyBox) -> Sticky {
  let insets = sticky.insets;
  Sticky {
    insets: [insets.top, insets.right, insets.bottom, insets.left],
    frame: frame(sticky.rect),
    containing: frame(sticky.containing_block),
  }
}

fn wire_serial(serial: NonZeroU64) -> u32 {
  u32::try_from(serial.get()).expect("a page issues fewer than 2^32 scroll requests")
}

impl Engine {
  pub(crate) fn adopt_scrolls(&mut self, reports: &[ScrollReport]) -> bool {
    let heard = HeardScrolls {
      scroll: self.hears(SCROLL_EVENT),
      scroll_end: self.hears(SCROLL_END_EVENT),
    };
    let mut known = false;
    let mut adopted: SmallVec<[NodeId; 4]> = SmallVec::new();
    for report in reports {
      let finite =
        report.offset.is_finite() && report.reach.is_finite() && report.anchor_shift.is_finite();
      let Some(node) = self.ids.node(report.id).filter(|_| finite) else {
        continue;
      };
      if !self.document.is_scroll_container(node) {
        continue;
      }
      known = true;
      let scroll = AdoptedScroll {
        offset: report.offset,
        reach: report.reach,
        request: report.serial,
        taken_over: report.taken_over,
        anchor_shift: report.anchor_shift,
        at_rest: report.at_rest,
      };
      if self
        .components
        .adopt_scroll(&mut self.document, heard, node, &scroll)
      {
        adopted.push(node);
      }
    }
    self
      .components
      .finish_adopting(&mut self.document, &adopted);
    known
  }

  pub(super) fn queue_instant_scrolls(&mut self) {
    if self.document.has_instant_scrolls() {
      let heard = HeardScrolls {
        scroll: self.hears(SCROLL_EVENT),
        scroll_end: self.hears(SCROLL_END_EVENT),
      };
      self
        .components
        .queue_instant_scrolls(&mut self.document, heard);
    }
  }

  fn hears(&self, name: &str) -> bool {
    self.document.has_listeners_for(name) || self.observed.contains(name)
  }

  pub(super) fn sync_anchor_shifts(&mut self) {
    let mut shifted: SmallVec<[(u32, Vector2D<f32>); 2]> = SmallVec::new();
    for (&node, sent) in &mut self.scrolls.scrollers {
      let sum = self.document.scroll_anchor_shift(node);
      if sum != sent.shift
        && self.document.is_scroll_container(node)
        && let Some(wire) = self.ids.get(node)
      {
        sent.shift = sum;
        shifted.push((wire, sum));
      }
    }
    shifted.sort_unstable_by_key(|(id, _)| *id);
    for (id, sum) in shifted {
      self.writer.scroll(&ScrollOp::Shift {
        id,
        sum: point(sum),
      });
    }
  }

  pub(super) fn release_sticky(
    &mut self,
    reconciled: &Reconciled,
    restyled: impl Iterator<Item = NodeId>,
  ) -> Vec<NodeId> {
    for node in &reconciled.destroyed {
      self.scrolls.scrollers.remove(node);
      self.scrolls.sticky.remove(node);
      self.scrolls.fold_slots.remove(node);
    }
    let shown = reconciled.created.iter().chain(&reconciled.revealed);
    for node in shown.copied().chain(restyled) {
      if self.tree.shows(node) && self.document.sticky_box(node).is_some() {
        self.scrolls.sticky.entry(node).or_default();
      }
    }
    for &node in &reconciled.created {
      let tag = self.document.get(node).and_then(Node::tag_name);
      if tag.is_some_and(|tag| tag == SCROLL_COORDINATOR_SLOT_TAG || tag == X_FOLDVIEW_SLOT_TAG) {
        self.scrolls.fold_slots.insert(node, None);
      }
    }
    let mut released: Vec<NodeId> = self
      .scrolls
      .sticky
      .keys()
      .copied()
      .filter(|node| self.tree.shows(*node) && self.document.sticky_box(*node).is_none())
      .collect();
    released.sort_unstable_by_key(|node| self.ids.get(*node));
    for node in &released {
      self.scrolls.sticky.remove(node);
      let id = self.ids.get(*node).expect("a shown node has a number");
      self.writer.scroll(&ScrollOp::ClearSticky { id });
      self.tree.forget_layout(*node);
    }
    released
  }

  pub(super) fn sync_scrolls(&mut self, scrollers: &[NodeId], placed: &[NodeId]) {
    self.sync_scrollers(scrollers);
    self.sync_sticky(placed);
    self.sync_fold_slots();
    self.sync_requests();
  }

  fn sync_scrollers(&mut self, scrollers: &[NodeId]) {
    let document = &self.document;
    self
      .scrolls
      .scrollers
      .retain(|node, _| document.scroll_box(*node).is_some() || !self.tree.shows(*node));
    let mut known: Vec<(u32, NodeId)> = scrollers
      .iter()
      .chain(self.scrolls.scrollers.keys())
      .filter(|node| self.tree.shows(**node))
      .filter_map(|node| Some((self.ids.get(*node)?, *node)))
      .collect();
    known.sort_unstable_by_key(|(id, _)| *id);
    known.dedup();
    for (id, node) in known {
      let Some(scroll_box) = document.scroll_box(node) else {
        continue;
      };
      let writer = &mut self.writer;
      let sent = self.scrolls.scrollers.entry(node).or_insert_with(|| {
        let shift = document.scroll_anchor_shift(node);
        writer.scroll(&ScrollOp::Track {
          id,
          offset: point(scroll_box.offset),
          shift: point(shift),
        });
        SentScroller {
          shift,
          ..SentScroller::default()
        }
      });
      let (x, y) = scroll_box.wrap_period();
      let circular = x
        .map(|period| (true, period))
        .or(y.map(|period| (false, period)));
      if circular != sent.circular {
        sent.circular = circular;
        writer.scroll(&ScrollOp::SetCircular {
          id,
          horizontal: circular.is_some_and(|(horizontal, _)| horizontal),
          period: circular.map(|(_, period)| period),
        });
      }
    }
  }

  fn sync_sticky(&mut self, placed: &[NodeId]) {
    let mut moved: Vec<(u32, Sticky)> = Vec::new();
    for (&node, sent) in &mut self.scrolls.sticky {
      if !self.tree.shows(node) {
        continue;
      }
      let (Some(now), Some(id)) = (self.document.sticky_box(node), self.ids.get(node)) else {
        continue;
      };
      let now = sticky(&now);
      if *sent != Some(now) || placed.contains(&node) {
        *sent = Some(now);
        moved.push((id, now));
      }
    }
    moved.sort_unstable_by_key(|(id, _)| *id);
    for (id, sticky) in moved {
      self.writer.scroll(&ScrollOp::SetSticky { id, sticky });
    }
  }

  fn sync_fold_slots(&mut self) {
    let mut changed: Vec<(u32, Option<u32>)> = Vec::new();
    for (&slot, sent) in &mut self.scrolls.fold_slots {
      if !self.tree.shows(slot) {
        continue;
      }
      let coordinator = self.document.layout_box_parent(slot).filter(|above| {
        let tag = self.document.get(*above).and_then(Node::tag_name);
        tag.is_some_and(|tag| tag == SCROLL_COORDINATOR_TAG || tag == X_FOLDVIEW_TAG)
          && self
            .document
            .scroll_box(*above)
            .is_some_and(|scroll| scroll.user_scrollable.y)
      });
      if *sent != coordinator {
        *sent = coordinator;
        let slot = self.ids.get(slot).expect("a shown node has a number");
        changed.push((slot, coordinator.and_then(|id| self.ids.get(id))));
      }
    }
    changed.sort_unstable_by_key(|(slot, _)| *slot);
    for (slot, coordinator) in changed {
      self
        .writer
        .scroll(&ScrollOp::SetFoldSlot { slot, coordinator });
    }
  }

  fn sync_requests(&mut self) {
    for node in self.document.driven_scrollers() {
      let (Some(id), Some(sent)) = (self.ids.get(node), self.scrolls.scrollers.get_mut(&node))
      else {
        continue;
      };
      if let Some(request) = self.document.scroll_request(node)
        && sent.request != Some(request.serial)
      {
        sent.request = Some(request.serial);
        self.writer.scroll(&ScrollOp::ScrollTo {
          id,
          serial: wire_serial(request.serial),
          target: point(request.target),
          smooth: request.behavior == ScrollBehavior::Smooth,
          yields_to_pointer: request.yields_to_pointer,
          continues: request.continues.map(wire_serial),
        });
      }
      if let Some(run) = self.document.pending_auto_scroll(node)
        && sent.auto_scroll != Some(run.serial)
      {
        sent.auto_scroll = Some(run.serial);
        self.writer.scroll(&ScrollOp::AutoScroll {
          id,
          serial: wire_serial(run.serial),
          rate: run.rate,
          horizontal: run.horizontal,
          stop_at_edge: run.stop_at_edge,
        });
      }
    }
  }
}
