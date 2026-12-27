// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! What each section of a container is to a realm, and its text as a
//! function body: the form of a card body the browser's own engine runs,
//! which loads no ES module.
//!
//! The names a function body is given are `web_core_engine::lynx::page::script`'s
//! `MTS_CHUNK_IMPORTS`, the list the boot module hands the realm, so the text
//! here depends on no JavaScript engine and compiles on every target.
//!
//! A section's role is decided once, by [`lepus_chunk`] and
//! [`section_chunk`], from its name alone; the writers below map a [`Chunk`]
//! to its text.
//!
//! [`FunctionBodyTable`] is every body the main-thread realm can load of a
//! decoded template, under its URL (`section_url.rs`). The URLs, and the
//! collisions refused, are `placement.rs`'s walk. The background scripts
//! (`Manifest`) are not the engine's: the page hands them to the background
//! thread's Worker.
//!
//! A lazy bundle's `root` is an expression, whose value is the component's, as
//! web-core reads it; the root of any other container is a program.

use std::sync::LazyLock;

use serde_json::Value;
use url::Url;
use web_core_engine::lynx::page::script::import_names;

use crate::bundle::placement::{Placement, Section, SectionConflict};
use crate::bundle::section_url::named_chunk_url;
use crate::bundle::web::WebTemplate;

const CHUNK_SCOPE_OPEN: &str = "(function () { ";

const CHUNK_SCOPE_CLOSE: &str = "\n})();";

const ROOT: &str = "root";
const MAIN_THREAD_SECTION: &str = "main-thread";
const MAIN_THREAD_SUFFIX: &str = "__main-thread";

const STRICT: &str = "\"use strict\"; ";

static MTS_REBINDING: LazyLock<String> = LazyLock::new(|| {
  format!(
    "this.rebind(function () {{ [{}] = arguments; }}); ",
    import_names()
  )
});

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Chunk {
  Root,
  MainThread,
  MainThreadCommonJs,
  Lepus,
  Json,
  CommonJs,
}

pub(crate) fn bare(name: &str) -> &str {
  name.strip_prefix('/').unwrap_or(name)
}

fn main_thread_chunk(name: &str) -> Option<Chunk> {
  if name.ends_with(MAIN_THREAD_SUFFIX) {
    Some(Chunk::MainThreadCommonJs)
  } else if name == MAIN_THREAD_SECTION {
    Some(Chunk::MainThread)
  } else {
    None
  }
}

pub(crate) fn lepus_chunk(name: &str) -> Chunk {
  let name = bare(name);
  main_thread_chunk(name).unwrap_or(if name == ROOT {
    Chunk::Root
  } else {
    Chunk::Lepus
  })
}

pub(crate) fn section_chunk(name: &str) -> Chunk {
  let name = bare(name);
  main_thread_chunk(name).unwrap_or(if json_path(name) {
    Chunk::Json
  } else {
    Chunk::CommonJs
  })
}

#[expect(
  clippy::case_sensitive_file_extension_comparisons,
  reason = "a URL path is case-sensitive, as is Node's own extension match"
)]
fn json_path(name: &str) -> bool {
  name.ends_with(".json")
}

fn function_body_source(body: &str) -> String {
  [STRICT, CHUNK_SCOPE_OPEN, body, CHUNK_SCOPE_CLOSE].concat()
}

fn mts_function_source(body: &str) -> String {
  [
    STRICT,
    &MTS_REBINDING,
    CHUNK_SCOPE_OPEN,
    body,
    CHUNK_SCOPE_CLOSE,
  ]
  .concat()
}

fn main_thread_function_source(body: &str) -> String {
  [
    STRICT,
    &MTS_REBINDING,
    CHUNK_SCOPE_OPEN,
    "module.exports = ",
    body,
    CHUNK_SCOPE_CLOSE,
  ]
  .concat()
}

fn function_source(chunk: Chunk, body: &str) -> String {
  match chunk {
    Chunk::Root | Chunk::Lepus | Chunk::MainThreadCommonJs => mts_function_source(body),
    Chunk::MainThread => main_thread_function_source(body),
    Chunk::CommonJs => function_body_source(body),
    Chunk::Json => body.to_owned(),
  }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct FunctionBodyTable {
  pub main_thread: Vec<(Url, String)>,
  pub entry: Option<Url>,
}

impl WebTemplate {
  pub(crate) fn function_body_table(
    &self,
    container: &Url,
  ) -> Result<FunctionBodyTable, SectionConflict> {
    let lazy = self.config.get("isLazy").and_then(Value::as_str) == Some("true");
    let write = |section: Section, name: &str, body: &str| match section.chunk(name) {
      Chunk::Root if lazy => main_thread_function_source(body),
      chunk => function_source(chunk, body),
    };
    let mut placement = Placement::default();
    placement.lepus_code(
      container,
      self
        .lepus_code
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str())),
      write,
    )?;
    placement.custom_sections(container, self.custom_sections.as_ref(), write)?;
    Ok(FunctionBodyTable {
      main_thread: placement.into_entries().into_iter().collect(),
      entry: self
        .lepus_code
        .contains_key(ROOT)
        .then(|| named_chunk_url(container, ROOT)),
    })
  }
}

#[cfg(test)]
mod tests {
  use url::Url;

  use super::{
    CHUNK_SCOPE_CLOSE, CHUNK_SCOPE_OPEN, MTS_REBINDING, STRICT, function_source, lepus_chunk,
    section_chunk,
  };
  use crate::bundle::web;

  fn main_thread_body(name: &str, body: &str) -> String {
    function_source(lepus_chunk(name), body)
  }

  fn section_body(path: &str, body: &str) -> String {
    function_source(section_chunk(path), body)
  }

  #[test]
  fn a_decoded_template_answers_each_chunk_as_a_function_body() {
    let template =
      web::decode(&crate::fixtures::sections("basic-bindtap")).expect("the fixture decodes");
    let root = &template.lepus_code["root"];
    let rebinding = format!(
      "this.rebind(function () {{ [{}] = arguments; }}); ",
      web_core_engine::lynx::page::script::import_names()
    );
    assert_eq!(*MTS_REBINDING, rebinding);
    assert!(rebinding.starts_with("this.rebind(function () { [__Card__, lynx, "));
    assert_eq!(
      main_thread_body("root", root),
      format!("\"use strict\"; {rebinding}(function () {{ {root}\n}})();")
    );

    assert_eq!(
      section_body("utils", "f();"),
      [STRICT, CHUNK_SCOPE_OPEN, "f();", CHUNK_SCOPE_CLOSE].concat()
    );
  }

  #[test]
  fn the_table_places_each_body_where_the_container_registers_it() {
    let template =
      web::decode(&crate::fixtures::sections("basic-bindtap")).expect("the fixture decodes");
    let container = Url::parse("https://example.com/cards/basic.web.bundle?v=1").unwrap();
    let table = template.function_body_table(&container).unwrap();
    assert_eq!(
      table.entry.as_ref().map(Url::as_str),
      Some("https://example.com/cards/basic.web.bundle/root.js?v=1")
    );
    let entry = table.entry.as_ref().unwrap();
    let root = table.main_thread.iter().find(|(url, _)| url == entry);
    assert_eq!(
      root.map(|(_, body)| body.clone()),
      Some(main_thread_body("root", &template.lepus_code["root"]))
    );
  }

  #[test]
  fn the_root_of_a_lazy_bundle_is_its_value() {
    let template = |lazy: &str| web::WebTemplate {
      config: [("isLazy".to_owned(), lazy.into())].into_iter().collect(),
      lepus_code: [("root".to_owned(), "(function () {})".to_owned())].into(),
      ..web::WebTemplate::default()
    };
    let container = Url::parse("https://example.com/lazy.web.bundle").unwrap();
    let root = |lazy: &str| {
      let table = template(lazy).function_body_table(&container).unwrap();
      table.main_thread.into_iter().next().unwrap().1
    };
    assert!(root("true").ends_with("(function () { module.exports = (function () {})\n})();"));
    assert!(root("false").ends_with("(function () { (function () {})\n})();"));
  }

  #[test]
  fn two_bodies_at_one_url_are_refused() {
    let template = web::WebTemplate {
      lepus_code: [("x".to_owned(), "f();".to_owned())].into(),
      custom_sections: Some(serde_json::json!({ "x": { "content": "g();" } })),
      ..web::WebTemplate::default()
    };
    let container = Url::parse("https://example.com/card.web.bundle").unwrap();
    let conflict = template.function_body_table(&container).unwrap_err();
    assert_eq!(
      conflict.0.as_str(),
      "https://example.com/card.web.bundle/x.js"
    );
  }

  #[test]
  fn a_main_thread_section_is_its_value_and_a_json_section_its_text() {
    let main_thread = main_thread_body("main-thread", "(function (e) {})");
    assert!(main_thread.ends_with("(function () { module.exports = (function (e) {})\n})();"));
    let library = main_thread_body("lib__main-thread", "module.exports = 1;");
    assert!(library.ends_with("(function () { module.exports = 1;\n})();"));
    assert!(library.contains("this.rebind("));
    let chunk = main_thread_body("chunk", "f();");
    assert!(chunk.ends_with("(function () { f();\n})();"));
    assert_eq!(section_body("/data.json", "{\"a\":1}"), "{\"a\":1}");
  }
}
