// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

#![deny(unreachable_pub)]
#![warn(clippy::undocumented_unsafe_blocks)]

//! `web-core-engine` — a generic, stylo-integrated W3C-DOM-subset document tree.
//!
//! Two modules are public: [`link`], the paths an embedder names, and
//! [`lynx`], the Lynx elements and the page contract, which reach the rest of
//! the crate through `link` alone. Every other module is private.

mod clock;
mod editing;
mod event;
mod html;
mod input;
mod layout;
mod layout_output;
pub mod link;
pub mod lynx;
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
