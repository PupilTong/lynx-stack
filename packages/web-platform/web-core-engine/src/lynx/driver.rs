// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! What a runtime keeps beside its document to drive the components: the
//! queue their events wait in, the pictures they asked for, the autoplay
//! deadlines, the reported text selections and the scrollers whose
//! `scrollend` is owed.
//!
//! Every method works on the document it is given and queues; none enters
//! JavaScript. A runtime calls them where its own turn of work has the
//! matching fact (a frame's scroll offsets, an image answer, a deadline) and
//! dispatches the queue when it may enter JavaScript, through
//! [`Components::dispatch_of`](crate::lynx::Components::dispatch_of).
//!
//! Where the document drives its scrolls itself, [`Components::report_scrolls`]
//! queues their events after input, a frame or a layout moved something, and
//! [`Components::adopt_scroll`] takes a move the browser made, of which only
//! the offset and `at_rest` are read. An offset the document already has is
//! no move, so an echo of a written one does nothing.
//!
//! Otherwise the host scrolls the elements it draws and reports offsets that can be
//! older than the document's own: a script scroll the host has not seen yet,
//! or an anchor shift. [`AdoptedScroll`] names what the host knew, so that the
//! older offset neither overwrites the script's nor loses the shift.
//!
//! A list's `scrollToPosition` keeps its target cell until the list stands on
//! it: a runtime calls [`Components::follow_list_targets`] after a layout and
//! lays out again where it answers that a scroll was re-aimed.
//!
//! Which event names a page listens to is the runtime's to know, because a
//! listener can live outside the document's own registrations.

use std::num::NonZeroU64;

use crate::link::clock::ClockInstant;
use crate::link::layout::Layout;
use crate::link::{ImageEvent, NodeId, Vector2D};
use smallvec::SmallVec;

use crate::lynx::list_target::ListTargets;
use crate::lynx::text::report_selection_changes;
use crate::lynx::{
  Autoplays, ComponentEvents, ImageSources, LynxDocument, PageConfig, SCROLL_END_EVENT,
  SCROLL_EVENT, SelectionReports, Viewport, apply_image_events, build_document,
};

#[derive(Debug, Default)]
pub struct Components {
  pub events: ComponentEvents,
  images: ImageSources,
  autoplays: Autoplays,
  list_targets: ListTargets,
  selections: SelectionReports,
  scrolling: SmallVec<[NodeId; 4]>,
}

#[derive(Clone, Copy, Debug)]
pub struct HeardScrolls {
  pub scroll: bool,
  pub scroll_end: bool,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct AdoptedScroll {
  pub offset: Vector2D<f32>,
  pub reach: Vector2D<f32>,
  pub request: Option<NonZeroU64>,
  pub taken_over: Option<NonZeroU64>,
  pub anchor_shift: Vector2D<f32>,
  pub at_rest: bool,
}

impl Components {
  #[must_use]
  pub fn new_document(&self, viewport: Viewport, config: PageConfig) -> LynxDocument {
    self.list_targets.clear();
    build_document(
      viewport,
      config,
      &self.events,
      self.autoplays.clone(),
      self.images.clone(),
      self.list_targets.clone(),
    )
  }

  #[must_use]
  pub fn next_deadline(&self) -> Option<ClockInstant> {
    self.autoplays.next_deadline()
  }

  pub fn run_due_autoplays(&self, document: &mut LynxDocument) {
    let Some(deadline) = self.autoplays.next_deadline() else {
      return;
    };
    let now = ClockInstant::now();
    if deadline <= now {
      self.autoplays.run_due(document, now);
    }
  }

  #[must_use]
  pub fn image_holders(&self, source: &str) -> SmallVec<[NodeId; 1]> {
    self.images.holders(source)
  }

  pub fn apply_image_events(&self, document: &mut LynxDocument, events: &[ImageEvent]) {
    let outcomes = apply_image_events(document, &self.images, events);
    self.events.queue_image(outcomes);
  }

  pub fn report_selection_changes(&mut self, document: &LynxDocument) {
    report_selection_changes(document, &mut self.selections, &self.events);
  }

  pub fn queue_text_layout(&self, document: &LynxDocument, node: NodeId) {
    let (Some(lines), Some(layout)) = (document.text_lines(node), document.rounded_layout(node))
    else {
      return;
    };
    let Layout {
      size,
      padding,
      border,
      ..
    } = layout;
    let width = size.width - padding.left - padding.right - border.left - border.right;
    let height = size.height - padding.top - padding.bottom - border.top - border.bottom;
    self.events.queue_text_layout(node, &lines, width, height);
  }

  pub fn queue_instant_scrolls(&mut self, document: &mut LynxDocument, heard: HeardScrolls) {
    for (node, previous) in document.take_instant_scrolls() {
      if heard.scroll {
        let delta = document.scroll_offset(node) - previous;
        self.events.queue_scroll(node, SCROLL_EVENT, delta);
      }
      self.note_scrolling(node);
    }
  }

  pub fn report_scrolls(
    &mut self,
    document: &mut LynxDocument,
    heard: HeardScrolls,
  ) -> SmallVec<[NodeId; 2]> {
    let mut moved = SmallVec::new();
    for scrolled in document.take_scroll_moves() {
      let (node, delta) = (scrolled.node, scrolled.delta);
      if heard.scroll && delta != Vector2D::zero() {
        self.events.queue_scroll(node, SCROLL_EVENT, delta);
      }
      if heard.scroll_end && scrolled.ended {
        self
          .events
          .queue_scroll(node, SCROLL_END_EVENT, Vector2D::zero());
      }
      moved.push(node);
    }
    if !moved.is_empty() {
      self.finish_adopting(document, &moved);
    }
    moved
  }

  pub fn follow_list_targets(&self, document: &mut LynxDocument) -> bool {
    self.list_targets.follow(document)
  }

  pub fn adopt_scroll(
    &mut self,
    document: &mut LynxDocument,
    heard: HeardScrolls,
    node: NodeId,
    scroll: &AdoptedScroll,
  ) -> bool {
    if document.scroll_motion().is_some() {
      document.place_adopted_scroll(node, scroll.offset, scroll.at_rest);
      return true;
    }
    if let Some(handled) = scroll.request {
      document.acknowledge_auto_scroll(node, handled);
    }
    if let Some(taken_over) = scroll.taken_over {
      self.list_targets.taken_over(node, taken_over);
    }
    if let Some(pending) = document.scroll_request(node) {
      let oldest = pending.oldest_valid_post();
      let Some(handled) = scroll.request.filter(|handled| *handled >= oldest) else {
        return false;
      };
      document.acknowledge_scroll_request(node, handled);
    }
    let before = document.scroll_offset(node);
    let unapplied = document.scroll_anchor_shift(node) - scroll.anchor_shift;
    let applied = document.scroll_to(node, scroll.offset + unapplied);
    document.set_scroll_reach(node, scroll.reach);
    if applied != before {
      if heard.scroll {
        self
          .events
          .queue_scroll(node, SCROLL_EVENT, applied - before);
      }
      self.note_scrolling(node);
    }
    if scroll.at_rest && document.pending_scroll_request(node).is_none() {
      self.list_targets.arrived(node);
    }
    if scroll.at_rest
      && let Some(index) = self.scrolling.iter().position(|&held| held == node)
    {
      self.scrolling.swap_remove(index);
      if heard.scroll_end {
        self
          .events
          .queue_scroll(node, SCROLL_END_EVENT, Vector2D::zero());
      }
    }
    true
  }

  pub fn finish_adopting(&mut self, document: &mut LynxDocument, adopted: &[NodeId]) {
    if !self.scrolling.is_empty() {
      self.scrolling.retain(|node| document.get(*node).is_some());
    }
    document.advance_scroll_timelines(adopted);
    document.redetermine_scrolled_fallbacks();
  }

  fn note_scrolling(&mut self, node: NodeId) {
    if !self.scrolling.contains(&node) {
      self.scrolling.push(node);
    }
  }
}
