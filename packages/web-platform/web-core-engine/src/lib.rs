// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

#![deny(unreachable_pub)]
#![warn(clippy::undocumented_unsafe_blocks)]

//! `web-core-engine` — a generic, stylo-integrated W3C-DOM-subset document tree.
//!
//! Its one public module is [`link`], the paths an embedder names; every
//! other module is private.

mod clock;
mod editing;
mod event;
mod html;
mod input;
mod layout;
mod layout_output;
pub mod link;
mod observe;
mod render;
mod scroll;
mod style;
#[cfg(test)]
mod test_common;
#[cfg(any(test, feature = "layout-test-utils"))]
mod test_utils;
#[cfg(test)]
mod tests;
mod tree;
mod visual;
