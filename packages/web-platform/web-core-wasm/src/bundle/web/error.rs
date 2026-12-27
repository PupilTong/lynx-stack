// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! Decode errors, and the bound every diagnostic that quotes input text
//! is cut to.

#[derive(Debug, thiserror::Error)]
pub(crate) enum DecodeError {
  #[error("not a Lynx web binary template: magic 0x{magic0:08x} 0x{magic1:08x}")]
  BadMagic { magic0: u32, magic1: u32 },
  #[error("unsupported template version {0} (this decoder supports <= 1)")]
  UnsupportedVersion(u32),
  #[error("unexpected end of input at offset {offset} (needed {needed} more bytes)")]
  UnexpectedEof { offset: usize, needed: usize },
  #[error("unknown section label {0}")]
  UnknownSection(u32),
  #[error(
    "the bundle carries module bytecode (section 8), which only a decoder whose maker vouches for the bundle accepts"
  )]
  ModuleBytecodeRefused,
  #[error("invalid {section} section: {reason}")]
  InvalidSection {
    section: &'static str,
    reason: String,
  },
  #[error("invalid JSON in {section} section")]
  Json {
    section: &'static str,
    #[source]
    source: serde_json::Error,
  },
  #[error("invalid StyleInfo section: {0}")]
  StyleInfo(String),
  #[error("invalid CustomSectionsStyleInfo section: {0}")]
  CustomSectionsStyleInfo(String),
}
