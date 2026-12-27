// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! The ops of what the browser scrolls: opcodes 16 to 23, one per way the
//! engine drives a scroll container, a sticky box or a fold pair on the main
//! thread. They follow one another in a flush as `docs/ui-ops.md`
//! ("Scrolling") says, and `ts/scroll/ops.ts` reads them.
//!
//! They are one enum of their own, which `Op::Scroll` carries, because they
//! are written, read, printed and applied by modules of their own: the rest
//! of the format only passes them on.
//!
//! A request's serial is the document's, which counts from 1 and stays far
//! below 2^32 in the life of a page; 0 on the wire means none.

#[cfg(test)]
use std::fmt;

use super::{NONE, NodeId, opcode};

#[cfg(test)]
const SMOOTH: u32 = 1;
#[cfg(test)]
const YIELDS_TO_POINTER: u32 = 2;
#[cfg(test)]
const HORIZONTAL: u32 = 1;
#[cfg(test)]
const STOP_AT_EDGE: u32 = 2;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Point {
  pub(crate) x: f32,
  pub(crate) y: f32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Frame {
  pub(crate) x: f32,
  pub(crate) y: f32,
  pub(crate) width: f32,
  pub(crate) height: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Sticky {
  pub(crate) insets: [Option<f32>; 4],
  pub(crate) frame: Frame,
  pub(crate) containing: Frame,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum ScrollOp {
  Shift {
    id: NodeId,
    sum: Point,
  },
  Track {
    id: NodeId,
    offset: Point,
    shift: Point,
  },
  SetCircular {
    id: NodeId,
    horizontal: bool,
    period: Option<f32>,
  },
  ScrollTo {
    id: NodeId,
    serial: u32,
    target: Point,
    smooth: bool,
    yields_to_pointer: bool,
    continues: Option<u32>,
  },
  AutoScroll {
    id: NodeId,
    serial: u32,
    rate: f32,
    horizontal: bool,
    stop_at_edge: bool,
  },
  SetSticky {
    id: NodeId,
    sticky: Sticky,
  },
  ClearSticky {
    id: NodeId,
  },
  SetFoldSlot {
    slot: NodeId,
    coordinator: Option<NodeId>,
  },
}

const fn flags(first: bool, second: bool) -> u32 {
  first as u32 | (second as u32) << 1
}

impl ScrollOp {
  pub(super) fn encode(&self, mut record: impl FnMut(u8, &[u32])) {
    match *self {
      Self::Shift { id, sum } => record(
        opcode::SCROLL_SHIFT,
        &[id, sum.x.to_bits(), sum.y.to_bits()],
      ),
      Self::Track { id, offset, shift } => record(
        opcode::TRACK_SCROLLER,
        &[
          id,
          offset.x.to_bits(),
          offset.y.to_bits(),
          shift.x.to_bits(),
          shift.y.to_bits(),
        ],
      ),
      Self::SetCircular {
        id,
        horizontal,
        period,
      } => record(
        opcode::SET_CIRCULAR,
        &[
          id,
          u32::from(horizontal),
          period.unwrap_or_default().to_bits(),
        ],
      ),
      Self::ScrollTo {
        id,
        serial,
        target,
        smooth,
        yields_to_pointer,
        continues,
      } => record(
        opcode::SCROLL_TO,
        &[
          id,
          serial,
          target.x.to_bits(),
          target.y.to_bits(),
          flags(smooth, yields_to_pointer),
          continues.unwrap_or(0),
        ],
      ),
      Self::AutoScroll {
        id,
        serial,
        rate,
        horizontal,
        stop_at_edge,
      } => record(
        opcode::AUTO_SCROLL,
        &[id, serial, rate.to_bits(), flags(horizontal, stop_at_edge)],
      ),
      Self::SetSticky { id, sticky } => {
        let mut set = 0;
        let mut words = [0; 14];
        words[0] = id;
        for (at, inset) in sticky.insets.into_iter().enumerate() {
          if let Some(inset) = inset {
            set |= 1 << at;
            words[2 + at] = inset.to_bits();
          }
        }
        words[1] = set;
        for (at, frame) in [sticky.frame, sticky.containing].into_iter().enumerate() {
          let edges = [frame.x, frame.y, frame.width, frame.height];
          for (word, edge) in words[6 + at * 4..].iter_mut().zip(edges) {
            *word = edge.to_bits();
          }
        }
        record(opcode::SET_STICKY, &words);
      }
      Self::ClearSticky { id } => record(opcode::CLEAR_STICKY, &[id]),
      Self::SetFoldSlot { slot, coordinator } => {
        record(opcode::SET_FOLD_SLOT, &[slot, coordinator.unwrap_or(NONE)]);
      }
    }
  }

  #[cfg(test)]
  pub(super) fn decode<E>(
    code: u8,
    word: impl Fn(usize) -> Result<u32, E>,
  ) -> Result<Option<Self>, E> {
    let f32 = |at| word(at).map(f32::from_bits);
    let point = |at| {
      Ok(Point {
        x: f32(at)?,
        y: f32(at + 1)?,
      })
    };
    let frame = |at| {
      Ok(Frame {
        x: f32(at)?,
        y: f32(at + 1)?,
        width: f32(at + 2)?,
        height: f32(at + 3)?,
      })
    };
    let set = |at, flag| word(at).map(|flags| flags & flag != 0);
    Ok(Some(match code {
      opcode::SCROLL_SHIFT => Self::Shift {
        id: word(0)?,
        sum: point(1)?,
      },
      opcode::TRACK_SCROLLER => Self::Track {
        id: word(0)?,
        offset: point(1)?,
        shift: point(3)?,
      },
      opcode::SET_CIRCULAR => Self::SetCircular {
        id: word(0)?,
        horizontal: set(1, HORIZONTAL)?,
        period: Some(f32(2)?).filter(|period| *period > 0.0),
      },
      opcode::SCROLL_TO => Self::ScrollTo {
        id: word(0)?,
        serial: word(1)?,
        target: point(2)?,
        smooth: set(4, SMOOTH)?,
        yields_to_pointer: set(4, YIELDS_TO_POINTER)?,
        continues: Some(word(5)?).filter(|serial| *serial != 0),
      },
      opcode::AUTO_SCROLL => Self::AutoScroll {
        id: word(0)?,
        serial: word(1)?,
        rate: f32(2)?,
        horizontal: set(3, HORIZONTAL)?,
        stop_at_edge: set(3, STOP_AT_EDGE)?,
      },
      opcode::SET_STICKY => {
        let mut insets = [None; 4];
        for (at, inset) in insets.iter_mut().enumerate() {
          if set(1, 1 << at)? {
            *inset = Some(f32(2 + at)?);
          }
        }
        Self::SetSticky {
          id: word(0)?,
          sticky: Sticky {
            insets,
            frame: frame(6)?,
            containing: frame(10)?,
          },
        }
      }
      opcode::CLEAR_STICKY => Self::ClearSticky { id: word(0)? },
      opcode::SET_FOLD_SLOT => Self::SetFoldSlot {
        slot: word(0)?,
        coordinator: Some(word(1)?).filter(|id| *id != NONE),
      },
      _ => return Ok(None),
    }))
  }
}

#[cfg(test)]
impl fmt::Display for Point {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    write!(f, "{},{}", self.x, self.y)
  }
}

#[cfg(test)]
impl fmt::Display for Frame {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    write!(f, "{},{},{},{}", self.x, self.y, self.width, self.height)
  }
}

#[cfg(test)]
impl fmt::Display for ScrollOp {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    let word = |set: bool, word: &'static str| if set { word } else { "" };
    match *self {
      Self::Shift { id, sum } => write!(f, "scroll-shift {id} {sum}"),
      Self::Track { id, offset, shift } => {
        write!(f, "track-scroller {id} at={offset} shift={shift}")
      }
      Self::SetCircular {
        id,
        horizontal,
        period,
      } => match period {
        Some(period) => {
          let axis = if horizontal { "x" } else { "y" };
          write!(f, "set-circular {id} {axis} {period}")
        }
        None => write!(f, "set-circular {id} none"),
      },
      Self::ScrollTo {
        id,
        serial,
        target,
        smooth,
        yields_to_pointer,
        continues,
      } => {
        write!(
          f,
          "scroll-to {id} #{serial} {target}{}{}",
          word(smooth, " smooth"),
          word(yields_to_pointer, " yields")
        )?;
        continues.map_or(Ok(()), |call| write!(f, " continues=#{call}"))
      }
      Self::AutoScroll {
        id,
        serial,
        rate,
        horizontal,
        stop_at_edge,
      } => write!(
        f,
        "auto-scroll {id} #{serial} {rate}{}{}",
        word(horizontal, " x"),
        word(stop_at_edge, " stops")
      ),
      Self::SetSticky { id, sticky } => {
        write!(f, "set-sticky {id}")?;
        for (name, inset) in ["top", "right", "bottom", "left"].iter().zip(sticky.insets) {
          if let Some(inset) = inset {
            write!(f, " {name}={inset}")?;
          }
        }
        write!(f, " box={} in={}", sticky.frame, sticky.containing)
      }
      Self::ClearSticky { id } => write!(f, "clear-sticky {id}"),
      Self::SetFoldSlot { slot, coordinator } => match coordinator {
        Some(coordinator) => write!(f, "set-fold-slot {slot} {coordinator}"),
        None => write!(f, "set-fold-slot {slot} none"),
      },
    }
  }
}
