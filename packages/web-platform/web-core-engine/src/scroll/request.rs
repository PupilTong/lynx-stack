// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! Programmatic scroll requests: CSSOM-View's `scrollTo({behavior})` over a
//! document whose boxes a host scrolls.
//!
//! A document that drives its scrolls itself ([`super::motion`]) carries a
//! request out where it is made, and nothing below applies to it: no request
//! stays pending and none has a serial. The rest of this file goes when the
//! runtime no longer lets the browser scroll.
//!
//! The host moves containers on its own clock and posts the offsets back. A
//! programmatic scroll that only wrote the document's offset would be
//! overwritten by the next such post, and a smooth one has nobody on this side
//! to animate it. So a script-facing scroll is a request the host carries out,
//! with a serial number: a post naming an older serial than the container's
//! pending request is dropped, because it was made before the host saw the
//! request.
//!
//! Lynx's `autoScroll` names no position, so it is no [`ScrollRequest`] but
//! a state of the container the host keeps. Its changes are filed apart, so a
//! scroll request and an auto-scroll change made in one turn both arrive.
//!
//! A scroll whose target moved while it runs, as a list cell does when the
//! cells above it take their real size, is re-aimed: a new request that names
//! the one it continues, so the host keeps the motion it has and can decline
//! it when the user moved the container since that scroll began. A smooth one
//! leaves the document's offset alone, so posts made since then stay valid.
//!
//! After a layout, `driven_scrollers` names the containers the host has
//! something to do for, and `scroll_request`, `pending_auto_scroll` and
//! `scroll_anchor_shift` read it. Naming them drops what was asked of a
//! container that has no box to scroll any more.

use std::num::NonZeroU64;

use euclid::default::Vector2D;
use smallvec::SmallVec;

use super::ScrollBox;
use crate::tree::document::{Document, NodeId};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScrollBehavior {
  Instant,
  Smooth,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScrollRequest {
  pub serial: NonZeroU64,
  pub target: Vector2D<f32>,
  pub behavior: ScrollBehavior,
  pub yields_to_pointer: bool,
  pub continues: Option<NonZeroU64>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AutoScrollRequest {
  pub serial: NonZeroU64,
  pub rate: f32,
  pub horizontal: bool,
  pub stop_at_edge: bool,
}

impl ScrollRequest {
  #[must_use]
  pub fn oldest_valid_post(&self) -> NonZeroU64 {
    match self.behavior {
      ScrollBehavior::Instant => self.serial,
      ScrollBehavior::Smooth => self.continues.unwrap_or(self.serial),
    }
  }

  pub(crate) fn admitted_by(self, scroll_box: &ScrollBox) -> Self {
    Self {
      target: scroll_box.admit(self.target),
      ..self
    }
  }
}

impl Document {
  #[must_use]
  pub fn driven_scrollers(&mut self) -> SmallVec<[NodeId; 4]> {
    let state = self.layout_state();
    let requested = state.scroll_requests.keys().copied();
    let auto_scrolled = state.auto_scroll_requests.iter().map(|(node, _)| *node);
    let shifted = state
      .scroll_anchors
      .iter()
      .filter(|(_, anchor)| anchor.shift() != Vector2D::zero())
      .map(|(&node, _)| node);
    let mut driven: SmallVec<[NodeId; 4]> = SmallVec::new();
    for node in requested.chain(auto_scrolled).chain(shifted) {
      if !driven.contains(&node) && self.is_scroll_container(node) && self.has_layout_box(node) {
        driven.push(node);
      }
    }
    self.retain_scroll_requests(|node| driven.contains(&node));
    driven
  }

  #[must_use]
  pub fn scroll_request(&self, id: NodeId) -> Option<ScrollRequest> {
    let request = *self.layout_state().scroll_requests.get(&id)?;
    Some(request.admitted_by(&self.scroll_box(id)?))
  }

  pub fn auto_scroll(&mut self, id: NodeId, rate: f32, horizontal: bool, stop_at_edge: bool) {
    debug_assert!(rate.is_finite(), "an auto-scroll rate must be finite");
    if self.scroll_box(id).is_none() {
      return;
    }
    if self.scroll_motion().is_some() {
      self.run_auto_scroll(id, rate, horizontal, stop_at_edge);
      return;
    }
    let state = self.layout_state_mut();
    let serial = state.next_scroll_request;
    state.next_scroll_request = serial
      .checked_add(1)
      .expect("a document issues fewer than 2^64 scroll requests");
    let request = AutoScrollRequest {
      serial,
      rate,
      horizontal,
      stop_at_edge,
    };
    match state
      .auto_scroll_requests
      .iter_mut()
      .find(|(node, _)| *node == id)
    {
      Some((_, pending)) => *pending = request,
      None => state.auto_scroll_requests.push((id, request)),
    }
  }

  #[must_use]
  pub fn pending_auto_scroll(&self, id: NodeId) -> Option<AutoScrollRequest> {
    self
      .layout_state()
      .auto_scroll_requests
      .iter()
      .find(|(node, _)| *node == id)
      .map(|(_, request)| *request)
  }

  pub fn acknowledge_auto_scroll(&mut self, id: NodeId, serial: NonZeroU64) {
    let requests = &mut self.layout_state_mut().auto_scroll_requests;
    if !requests.is_empty() {
      requests.retain(|(node, request)| *node != id || request.serial > serial);
    }
  }

  pub fn scroll_to_with(
    &mut self,
    id: NodeId,
    offset: Vector2D<f32>,
    behavior: ScrollBehavior,
  ) -> Vector2D<f32> {
    self
      .request_scroll(id, offset, behavior, false)
      .unwrap_or_default()
  }

  pub fn scroll_to_yielding(
    &mut self,
    id: NodeId,
    offset: Vector2D<f32>,
    behavior: ScrollBehavior,
  ) -> bool {
    self.request_scroll(id, offset, behavior, true).is_some()
  }

  pub fn reaim_scroll(
    &mut self,
    id: NodeId,
    continues: NonZeroU64,
    offset: Vector2D<f32>,
    behavior: ScrollBehavior,
  ) {
    if self.request_scroll(id, offset, behavior, false).is_some()
      && let Some(request) = self.layout_state_mut().scroll_requests.get_mut(&id)
    {
      request.continues = Some(continues);
    }
  }

  pub(crate) fn follow_scroll_target(
    &mut self,
    id: NodeId,
    offset: Vector2D<f32>,
    behavior: ScrollBehavior,
  ) {
    if let Some(scroll_box) = self.scroll_box(id) {
      let target = scroll_box.admit(offset);
      self.apply_scroll_request(id, &scroll_box, target, behavior, false, true);
    }
  }

  pub(crate) fn request_scroll(
    &mut self,
    id: NodeId,
    offset: Vector2D<f32>,
    behavior: ScrollBehavior,
    yields_to_pointer: bool,
  ) -> Option<Vector2D<f32>> {
    debug_assert!(
      offset.x.is_finite() && offset.y.is_finite(),
      "scroll offsets must be finite, got {offset:?}"
    );
    let scroll_box = self.scroll_box(id)?;
    let target = scroll_box.admit(offset);
    if self.scroll_motion().is_some() {
      self.end_scroll_aim(id);
      return self.apply_scroll_request(
        id,
        &scroll_box,
        target,
        behavior,
        yields_to_pointer,
        false,
      );
    }
    if yields_to_pointer {
      let pending = self.layout_state().scroll_requests.get(&id);
      if pending.is_some_and(|pending| !pending.yields_to_pointer) {
        return None;
      }
    } else if behavior == ScrollBehavior::Instant {
      let previous = scroll_box.offset;
      let moved = self.scroll_to(id, target) != previous;
      let recorded = &mut self.layout_state_mut().instant_scrolls;
      if moved && !recorded.iter().any(|(held, _)| *held == id) {
        recorded.push((id, previous));
      }
    }
    let state = self.layout_state_mut();
    let serial = state.next_scroll_request;
    state.next_scroll_request = serial
      .checked_add(1)
      .expect("a document issues fewer than 2^64 scroll requests");
    state.scroll_requests.insert(
      id,
      ScrollRequest {
        serial,
        target,
        behavior,
        yields_to_pointer,
        continues: None,
      },
    );
    state.output.note_relevance_moved(id);
    Some(target)
  }

  pub fn take_instant_scrolls(&mut self) -> SmallVec<[(NodeId, Vector2D<f32>); 2]> {
    std::mem::take(&mut self.layout_state_mut().instant_scrolls)
  }

  #[must_use]
  pub fn has_instant_scrolls(&self) -> bool {
    !self.layout_state().instant_scrolls.is_empty()
  }

  #[must_use]
  pub fn pending_scroll_request(&self, id: NodeId) -> Option<NonZeroU64> {
    self
      .layout_state()
      .scroll_requests
      .get(&id)
      .map(|request| request.serial)
  }

  pub fn acknowledge_scroll_request(&mut self, id: NodeId, serial: NonZeroU64) {
    let requests = &mut self.layout_state_mut().scroll_requests;
    if requests
      .get(&id)
      .is_some_and(|request| request.serial <= serial)
    {
      requests.remove(&id);
    }
  }

  pub(crate) fn retain_scroll_requests(&mut self, keep: impl Fn(NodeId) -> bool) {
    let state = self.layout_state_mut();
    if !state.scroll_requests.is_empty() {
      state.scroll_requests.retain(|node, _| keep(*node));
    }
    if !state.auto_scroll_requests.is_empty() {
      state.auto_scroll_requests.retain(|(node, _)| keep(*node));
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::style::engine::StylesheetOrigin;
  use crate::tree::document::tests::device;

  fn scroller() -> (Document, NodeId) {
    let mut document: Document = Document::new(device(), "page");
    document.add_stylesheet(
      "page { display: flex; width: 800px; height: 600px; }
             .scroller { display: flex; flex-direction: column; overflow: scroll;
                         width: 100px; height: 100px; }
             .content { flex-shrink: 0; width: 100px; height: 400px; }",
      StylesheetOrigin::Author,
    );
    let root = document.document_element().id();
    let scroller = document.create_element("view");
    document.add_class(scroller, "scroller");
    document.append_child(root, scroller);
    let content = document.create_element("view");
    document.add_class(content, "content");
    document.append_child(scroller, content);
    document.layout_with_relevance();
    (document, scroller)
  }

  fn host_request(document: &mut Document, id: NodeId) -> Option<ScrollRequest> {
    document.layout_with_relevance();
    let driven = document.driven_scrollers().contains(&id);
    driven.then(|| document.scroll_request(id)).flatten()
  }

  #[test]
  fn an_instant_request_moves_the_document_and_reaches_the_host_clamped() {
    let (mut document, scroller) = scroller();
    let target = document.scroll_to_with(
      scroller,
      Vector2D::new(50.0, 900.0),
      ScrollBehavior::Instant,
    );
    assert_eq!(target, Vector2D::new(0.0, 300.0), "clamped to the range");
    assert_eq!(document.scroll_offset(scroller), target);
    let request = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(request.target, target);
    assert_eq!(request.behavior, ScrollBehavior::Instant);
    assert_eq!(
      document.pending_scroll_request(scroller),
      Some(request.serial)
    );
  }

  #[test]
  fn a_re_aim_continues_the_scroll_it_names() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 200.0), ScrollBehavior::Smooth);
    let call = document.pending_scroll_request(scroller).expect("recorded");
    document.reaim_scroll(
      scroller,
      call,
      Vector2D::new(0.0, 900.0),
      ScrollBehavior::Smooth,
    );
    let smooth = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(smooth.target, Vector2D::new(0.0, 300.0), "clamped");
    assert_eq!(smooth.continues, Some(call));
    assert!(smooth.serial > call);
    assert_eq!(smooth.oldest_valid_post(), call);
    assert_eq!(document.scroll_offset(scroller), Vector2D::zero());
    document.reaim_scroll(
      scroller,
      call,
      Vector2D::new(0.0, 100.0),
      ScrollBehavior::Instant,
    );
    let instant = document.scroll_request(scroller).expect("recorded");
    assert_eq!(instant.oldest_valid_post(), instant.serial);
    assert_eq!(document.scroll_offset(scroller), Vector2D::new(0.0, 100.0));
    document.scroll_to_with(scroller, Vector2D::zero(), ScrollBehavior::Smooth);
    let next = document.scroll_request(scroller).expect("recorded");
    assert_eq!(next.continues, None);
    assert_eq!(next.oldest_valid_post(), next.serial);
  }

  #[test]
  fn a_host_reads_and_a_box_that_is_gone_drops_what_was_asked() {
    let (mut document, scroller) = scroller();
    assert!(document.driven_scrollers().is_empty());
    document.scroll_to_with(scroller, Vector2D::new(0.0, 250.0), ScrollBehavior::Smooth);
    document.auto_scroll(scroller, 60.0, false, true);
    document.add_stylesheet(".content { height: 200px; }", StylesheetOrigin::Author);
    document.layout();
    assert_eq!(document.driven_scrollers().as_slice(), [scroller]);
    let read = document.scroll_request(scroller).expect("pending");
    assert_eq!(read.target, Vector2D::new(0.0, 100.0), "clamped anew");
    assert_eq!(host_request(&mut document, scroller), Some(read));

    document.set_inline_style(scroller, "display: none");
    document.layout();
    assert!(document.driven_scrollers().is_empty());
    document.set_inline_style(scroller, "");
    document.layout();
    assert_eq!(document.scroll_request(scroller), None, "dropped for good");
    assert_eq!(document.pending_auto_scroll(scroller), None);
  }

  #[test]
  fn a_shifted_scroller_is_driven_without_a_request() {
    let (mut document, scroller) = scroller();
    let child = document.create_element("view");
    document.add_class(child, "content");
    document.append_child(scroller, child);
    document.layout();
    document.scroll_to(scroller, Vector2D::new(0.0, 450.0));
    let first = document.get(scroller).expect("live").flat_children()[0];
    document.set_inline_style(first, "height: 460px");
    document.layout();
    assert_eq!(
      document.scroll_anchor_shift(scroller),
      Vector2D::new(0.0, 60.0)
    );
    assert_eq!(document.driven_scrollers().as_slice(), [scroller]);
    assert_eq!(document.scroll_request(scroller), None);
  }

  #[test]
  fn a_smooth_request_leaves_the_document_offset_to_the_host() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 120.0), ScrollBehavior::Smooth);
    assert_eq!(document.scroll_offset(scroller), Vector2D::zero());
    let request = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(request.target, Vector2D::new(0.0, 120.0));
    assert_eq!(request.behavior, ScrollBehavior::Smooth);
  }

  #[test]
  fn the_target_is_clamped_again_to_the_range_the_layout_left() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 250.0), ScrollBehavior::Smooth);
    document.add_stylesheet(".content { height: 200px; }", StylesheetOrigin::Author);
    let request = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(request.target, Vector2D::new(0.0, 100.0));
  }

  #[test]
  fn a_circular_target_stands_anywhere_in_the_period() {
    let circular = || {
      let (mut document, node) = scroller();
      document.set_inline_style(node, "overscroll-behavior-y: circular");
      document.layout_with_relevance();
      (document, node)
    };
    let (mut document, node) = circular();
    assert_eq!(
      document.scroll_to_with(node, Vector2D::new(0.0, 350.0), ScrollBehavior::Smooth),
      Vector2D::new(0.0, 350.0),
    );
    let request = host_request(&mut document, node).expect("the host reads it");
    assert_eq!(request.target, Vector2D::new(0.0, 350.0), "past max, kept");
    assert_eq!(
      document.scroll_to_with(node, Vector2D::new(0.0, -30.0), ScrollBehavior::Instant),
      Vector2D::new(0.0, 370.0),
    );
    assert_eq!(document.scroll_offset(node), Vector2D::new(0.0, 370.0));

    let (mut document, node) = circular();
    document.scroll_to_with(node, Vector2D::new(0.0, 350.0), ScrollBehavior::Smooth);
    document.add_stylesheet(".content { height: 200px; }", StylesheetOrigin::Author);
    let request = host_request(&mut document, node).expect("the host reads it");
    assert_eq!(request.target, Vector2D::new(0.0, 150.0));
  }

  #[test]
  fn the_latest_request_wins_and_an_acknowledgement_ends_it() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 100.0), ScrollBehavior::Smooth);
    let first = document.pending_scroll_request(scroller).expect("recorded");
    document.scroll_to_with(scroller, Vector2D::new(0.0, 200.0), ScrollBehavior::Instant);
    let second = document.pending_scroll_request(scroller).expect("recorded");
    assert!(second > first, "serials are ordered");
    let request = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(
      (request.serial, request.target),
      (second, Vector2D::new(0.0, 200.0))
    );

    document.acknowledge_scroll_request(scroller, first);
    assert_eq!(
      document.pending_scroll_request(scroller),
      Some(second),
      "an older serial acknowledges nothing"
    );
    document.acknowledge_scroll_request(scroller, second);
    assert_eq!(document.pending_scroll_request(scroller), None);
    document.set_inline_style(scroller, "opacity: 0.5");
    assert_eq!(
      host_request(&mut document, scroller),
      None,
      "the next update has nothing"
    );
  }

  #[test]
  fn a_node_that_is_no_scroll_container_records_nothing() {
    let (mut document, scroller) = scroller();
    let root = document.document_element().id();
    assert_eq!(
      document.scroll_to_with(root, Vector2D::new(0.0, 10.0), ScrollBehavior::Smooth),
      Vector2D::zero()
    );
    assert_eq!(document.pending_scroll_request(root), None);
    assert_eq!(document.pending_scroll_request(scroller), None);
  }

  #[test]
  fn a_request_whose_container_stops_scrolling_is_dropped() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 100.0), ScrollBehavior::Smooth);
    document.set_inline_style(scroller, "overflow: visible");
    document.layout_with_relevance();
    assert!(document.driven_scrollers().is_empty());
    assert_eq!(document.pending_scroll_request(scroller), None);
  }

  #[test]
  fn a_request_dies_with_its_node() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 100.0), ScrollBehavior::Smooth);
    assert_eq!(document.layout_state().scroll_requests.len(), 1);
    document.drop_subtree(scroller);
    assert!(document.layout_state().scroll_requests.is_empty());
    assert_eq!(document.pending_scroll_request(scroller), None);
  }

  #[test]
  fn a_yielding_request_moves_no_offset_and_gives_way_to_a_scripts() {
    let (mut document, scroller) = scroller();
    assert!(document.scroll_to_yielding(
      scroller,
      Vector2D::new(0.0, 900.0),
      ScrollBehavior::Instant
    ));
    assert_eq!(document.scroll_offset(scroller), Vector2D::zero());
    let first = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(first.target, Vector2D::new(0.0, 300.0), "clamped as any");
    assert_eq!(first.behavior, ScrollBehavior::Instant);
    assert!(first.yields_to_pointer);

    assert!(document.scroll_to_yielding(
      scroller,
      Vector2D::new(0.0, 100.0),
      ScrollBehavior::Smooth
    ));
    let second = host_request(&mut document, scroller).expect("the host reads it");
    assert!(second.serial > first.serial, "its own kind is replaced");
    assert!(second.yields_to_pointer);

    document.scroll_to_with(scroller, Vector2D::new(0.0, 200.0), ScrollBehavior::Smooth);
    assert!(!document.scroll_to_yielding(
      scroller,
      Vector2D::new(0.0, 50.0),
      ScrollBehavior::Smooth
    ));
    let third = host_request(&mut document, scroller).expect("the host reads it");
    assert_eq!(third.target, Vector2D::new(0.0, 200.0));
    assert!(!third.yields_to_pointer);

    let root = document.document_element().id();
    assert!(
      !document.scroll_to_yielding(root, Vector2D::zero(), ScrollBehavior::Smooth),
      "no scroll container, no request"
    );
  }

  #[test]
  fn an_auto_scroll_change_is_kept_beside_a_scroll_request() {
    let (mut document, scroller) = scroller();
    document.scroll_to_with(scroller, Vector2D::new(0.0, 40.0), ScrollBehavior::Instant);
    document.auto_scroll(scroller, 60.0, false, true);
    assert_eq!(
      document.scroll_offset(scroller),
      Vector2D::new(0.0, 40.0),
      "only the scroll request moved the document"
    );
    let moved = document.pending_scroll_request(scroller).expect("kept");
    assert_eq!(
      host_request(&mut document, scroller).map(|request| request.serial),
      Some(moved),
      "the scroll request is still there"
    );
    let request = document.pending_auto_scroll(scroller).expect("kept");
    assert!(request.serial > moved, "one counter orders both");
    assert_eq!(
      (request.rate, request.horizontal, request.stop_at_edge),
      (60.0, false, true)
    );
  }

  #[test]
  fn the_latest_auto_scroll_change_wins_and_an_acknowledgement_ends_it() {
    let (mut document, scroller) = scroller();
    document.auto_scroll(scroller, 60.0, false, true);
    let first = document.pending_auto_scroll(scroller).expect("recorded");
    document.auto_scroll(scroller, 0.0, false, true);
    let second = document.pending_auto_scroll(scroller).expect("recorded");
    assert!(second.serial > first.serial, "serials are ordered");
    assert!(
      second.rate.abs() < f32::EPSILON,
      "the stop replaced the start"
    );

    document.acknowledge_auto_scroll(scroller, first.serial);
    assert_eq!(
      document.pending_auto_scroll(scroller),
      Some(second),
      "an older serial acknowledges nothing"
    );
    document.acknowledge_auto_scroll(scroller, second.serial);
    assert_eq!(document.pending_auto_scroll(scroller), None);
  }

  #[test]
  fn an_auto_scroll_change_with_no_scroll_container_goes_nowhere() {
    let (mut document, scroller) = scroller();
    let root = document.document_element().id();
    document.auto_scroll(root, 60.0, false, true);
    assert_eq!(document.pending_auto_scroll(root), None);

    document.auto_scroll(scroller, 60.0, false, true);
    document.set_inline_style(scroller, "overflow: visible");
    document.layout_with_relevance();
    assert!(document.driven_scrollers().is_empty());
    assert_eq!(document.pending_auto_scroll(scroller), None);
  }

  #[test]
  fn an_auto_scroll_change_dies_with_its_node() {
    let (mut document, scroller) = scroller();
    document.auto_scroll(scroller, 60.0, false, true);
    assert_eq!(document.layout_state().auto_scroll_requests.len(), 1);
    document.drop_subtree(scroller);
    assert_eq!(document.layout_state().auto_scroll_requests, []);
  }
}
