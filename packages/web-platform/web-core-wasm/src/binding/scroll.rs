// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! What the engine hears of the browser's scrolling, and the clock of
//! what scrolls by itself: the reports of `ts/scroll/scrollers.ts`, one flat
//! array for a whole message, and the autoplay deadlines of the components,
//! which the program waits for with a timer.

use std::num::NonZeroU64;

use wasm_bindgen::prelude::wasm_bindgen;
use web_core_engine::link::Vector2D;
use web_core_engine::link::clock::ClockInstant;

use super::Engine;
use crate::engine::ScrollReport;

const FIELDS: usize = 10;

#[expect(
  clippy::cast_possible_truncation,
  clippy::cast_sign_loss,
  reason = "the main thread sends back node numbers and serials the engine gave it, and CSS px"
)]
fn report(fields: &[f64; FIELDS]) -> ScrollReport {
  let [
    id,
    left,
    top,
    reach_x,
    reach_y,
    serial,
    shift_x,
    shift_y,
    at_rest,
    taken_over,
  ] = *fields;
  let px = |x: f64, y: f64| Vector2D::new(x as f32, y as f32);
  ScrollReport {
    id: id as u32,
    offset: px(left, top),
    reach: px(reach_x, reach_y),
    serial: NonZeroU64::new(serial as u64),
    taken_over: NonZeroU64::new(taken_over as u64),
    anchor_shift: px(shift_x, shift_y),
    at_rest: at_rest != 0.0,
  }
}

#[wasm_bindgen]
impl Engine {
  #[wasm_bindgen(js_name = adoptScrolls)]
  pub fn adopt_scrolls(&mut self, reports: &[f64]) -> bool {
    let reports: Vec<ScrollReport> = reports.as_chunks().0.iter().map(report).collect();
    self.inner.adopt_scrolls(&reports)
  }

  #[wasm_bindgen(js_name = nextAutoplay)]
  #[must_use]
  pub fn next_autoplay(&self) -> Option<f64> {
    let deadline = self.inner.components().next_deadline()?;
    let wait = deadline.saturating_duration_since(ClockInstant::now());
    Some(wait.as_secs_f64() * 1000.0)
  }

  #[wasm_bindgen(js_name = runAutoplays)]
  pub fn run_autoplays(&mut self) {
    let (components, document) = self.inner.components_and_document();
    components.run_due_autoplays(document);
  }
}
