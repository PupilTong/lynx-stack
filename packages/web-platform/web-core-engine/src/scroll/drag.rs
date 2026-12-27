// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! Pointer and wheel input that scrolls.
//!
//! The runtime reports each press at the node the browser hit, with the time
//! and the position in CSS pixels, and each answer says what the sequence did
//! so far. Nothing here tests a point against a box.
//!
//! A press looks for a container the user can scroll on either axis. It scrolls
//! nothing until it moved more than [`DRAG_SLOP`], and the slop is taken off
//! the first step. Each step then runs through the scroll chain from that
//! container.
//!
//! The travel that passes the slop decides an axis lock for the sequence: the
//! longer axis, unless only the other one has a container that can move. There
//! is no lock when one container is the nearest for both axes.
//!
//! What a sequence gives:
//! - `consumed`: a step of it moved something. It is a scroll from then on, so the page's press
//!   state ends and there is no tap. Movement that scrolled nothing leaves both alone.
//! - `stopped`: the press came down on a container that the user's own input had left moving, and
//!   stopped it. There is no tap either. A container that a request moves is not stopped, and the
//!   tap is delivered; the first step that moves something takes that motion over.
//!
//! A move whose default a listener prevented scrolls nothing, and the next one
//! starts from where it left the pointer. Touch and pen always drag. A mouse
//! drags when the runtime allows it, but not from selectable text, where its
//! drag selects.
//!
//! The release velocity is read from the last samples within a short window,
//! and is zero when the pointer rested before the release.

use euclid::default::{Point2D, Vector2D};
use smallvec::SmallVec;

use super::ScrollAxes;
use super::motion::{GestureId, MovedBy};
use crate::input::{PointerId, PointerKind};
use crate::layout::inline_flow::is_inline_box;
use crate::tree::document::{Document, NodeId};

const DRAG_SLOP: f32 = 8.0;

const VELOCITY_WINDOW_SECONDS: f64 = 0.1;

const VELOCITY_MIN_SPAN_SECONDS: f64 = 0.005;

const VELOCITY_SAMPLES: usize = 8;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PointerAnswer {
  pub consumed: bool,
  pub stopped: bool,
}

#[derive(Debug, Default)]
struct DragTrack {
  travelled: Vector2D<f32>,
  samples: SmallVec<[(f64, Vector2D<f32>); VELOCITY_SAMPLES]>,
}

impl DragTrack {
  fn step(&mut self, at: f64, delta: Vector2D<f32>) {
    self.travelled += delta;
    if self.samples.len() == VELOCITY_SAMPLES {
      self.samples.remove(0);
    }
    self.samples.push((at, self.travelled));
  }

  fn release_velocity(&self, at: f64) -> Vector2D<f32> {
    let Some(&(newest_at, newest)) = self.samples.last() else {
      return Vector2D::zero();
    };
    let oldest = self
      .samples
      .iter()
      .find(|(sampled_at, _)| newest_at - sampled_at <= VELOCITY_WINDOW_SECONDS);
    let Some(&(oldest_at, oldest)) = oldest else {
      return Vector2D::zero();
    };
    let span = newest_at - oldest_at;
    if at - newest_at > VELOCITY_WINDOW_SECONDS || span < VELOCITY_MIN_SPAN_SECONDS {
      return Vector2D::zero();
    }
    #[expect(
      clippy::cast_possible_truncation,
      reason = "a span of milliseconds is well inside f32"
    )]
    let span_ms = (span * 1000.0) as f32;
    (newest - oldest) / span_ms
  }
}

#[derive(Debug)]
pub(super) struct Press {
  pointer: PointerId,
  gesture: GestureId,
  from: Option<NodeId>,
  position: Point2D<f32>,
  axes: Option<ScrollAxes>,
  answer: PointerAnswer,
  track: DragTrack,
}

impl Document {
  pub fn pointer_down(
    &mut self,
    target: NodeId,
    pointer: PointerId,
    kind: PointerKind,
    position: Point2D<f32>,
    now: f64,
    prevented: bool,
  ) -> PointerAnswer {
    self.pointer_up(pointer, now);
    if !position.is_finite() {
      return PointerAnswer::default();
    }
    let gesture = self.motion_mut().next_gesture();
    let stopped = self.take_over_motion(target, gesture, false);
    let drags = match kind {
      PointerKind::Touch | PointerKind::Pen => true,
      PointerKind::Mouse => self.motion_mut().mouse_drags && !self.is_in_selectable_text(target),
    };
    let from = if drags && !prevented {
      self.chain_start(target, ScrollAxes { x: true, y: true })
    } else {
      None
    };
    let answer = PointerAnswer {
      consumed: false,
      stopped,
    };
    if stopped || from.is_some() {
      self.motion_mut().presses.push(Press {
        pointer,
        gesture,
        from,
        position,
        axes: None,
        answer,
        track: DragTrack::default(),
      });
    }
    answer
  }

  pub fn pointer_move(
    &mut self,
    pointer: PointerId,
    position: Point2D<f32>,
    now: f64,
    prevented: bool,
  ) -> PointerAnswer {
    let presses = &mut self.motion_mut().presses;
    let Some(press) = presses.iter_mut().find(|press| press.pointer == pointer) else {
      return PointerAnswer::default();
    };
    let answer = press.answer;
    let Some(from) = press.from.filter(|_| position.is_finite()) else {
      return answer;
    };
    if prevented {
      press.position = position;
      return answer;
    }
    let mut movement = position - press.position;
    let axes = if let Some(axes) = press.axes {
      axes
    } else {
      let distance = movement.length();
      if distance <= DRAG_SLOP {
        return answer;
      }
      let axes = self.drag_axes(from, movement);
      movement *= (distance - DRAG_SLOP) / distance;
      axes
    };
    if !axes.x {
      movement.x = 0.0;
    }
    if !axes.y {
      movement.y = 0.0;
    }
    let presses = &mut self.motion_mut().presses;
    let press = presses
      .iter_mut()
      .find(|press| press.pointer == pointer)
      .expect("the press is still down");
    press.axes = Some(axes);
    press.position = position;
    press.track.step(now, -movement);
    let gesture = press.gesture;
    let absorbed = self.move_chain(from, -movement, MovedBy::Gesture(gesture));
    if absorbed == Vector2D::zero() {
      return answer;
    }
    self.take_over_motion(from, gesture, true);
    let presses = &mut self.motion_mut().presses;
    let press = presses
      .iter_mut()
      .find(|press| press.pointer == pointer)
      .expect("a step ends no press");
    press.answer.consumed = true;
    press.answer
  }

  pub fn pointer_up(&mut self, pointer: PointerId, now: f64) -> PointerAnswer {
    let presses = &mut self.motion_mut().presses;
    let Some(index) = presses.iter().position(|press| press.pointer == pointer) else {
      return PointerAnswer::default();
    };
    let press = presses.remove(index);
    match press.from {
      Some(from) if press.answer.consumed => {
        let velocity = press.track.release_velocity(now);
        self.release_drag(from, press.gesture, velocity, now);
      }
      _ => self.end_gesture(press.gesture, Some(now)),
    }
    press.answer
  }

  pub fn scroll_wheel(
    &mut self,
    target: NodeId,
    delta: Vector2D<f32>,
    now: f64,
    prevented: bool,
  ) -> bool {
    if prevented || !delta.is_finite() {
      return false;
    }
    let axes = ScrollAxes {
      x: delta.x != 0.0,
      y: delta.y != 0.0,
    };
    self
      .chain_start(target, axes)
      .is_some_and(|from| self.move_chain(from, delta, MovedBy::Wheel(now)) != Vector2D::zero())
  }

  fn drag_axes(&self, from: NodeId, travel: Vector2D<f32>) -> ScrollAxes {
    let horizontal = match self.chain_takers(from) {
      [Some(x), Some(y)] if x != y => travel.x.abs() > travel.y.abs(),
      [Some(_), None] => true,
      [None, Some(_)] => false,
      _ => return ScrollAxes { x: true, y: true },
    };
    ScrollAxes {
      x: horizontal,
      y: !horizontal,
    }
  }

  fn is_in_selectable_text(&self, target: NodeId) -> bool {
    let mut current = self.get(target);
    while let Some(node) = current {
      if self.paragraph_node_of(node.id()).is_some() {
        return self.is_user_selectable(target);
      }
      if node.is_element() && !is_inline_box(node) {
        return false;
      }
      current = node.flat_parent();
    }
    false
  }
}
