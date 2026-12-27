// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

// The crate's lints set `unsafe_code = "warn"`, which any module can silence with a
// local `allow`. This crate holds no `unsafe` at all, and that is a property
// worth a machine check rather than a convention: `forbid` cannot be overridden
// from inside the crate, so introducing `unsafe` here has to be a deliberate
// edit to this line.
#![forbid(unsafe_code)]
#![deny(unreachable_pub)]

//! **web-core-layout** — a trait-first, statically-dispatched Flexbox, Grid, and
//! Starlight Linear/Relative engine for host-owned trees.

#[cfg(test)]
extern crate self as web_core_layout;

pub(crate) mod cache;
pub mod compute;
pub mod geometry;
pub mod invalidate;
pub mod style;
#[cfg(test)]
mod tests;
pub mod text;
pub mod tree;
