// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

//! The script contract a card's realm is written against: the names a card's
//! chunks are given, and the text of the main-thread boot module.
//!
//! The runtime's built-in TypeScript exports the names, and the bundle decoder
//! writes them as the parameters of the function a chunk's body becomes. The
//! boot module hands the realm the same list, and the realm passes the values,
//! so both read it here.
//!
//! The browser's own engine loads no ES module here: a module's text is a
//! `CommonJS` body, so the boot module takes its imports from `require` and
//! leaves its export on `exports`.
//!
//! [`boot_module`] is a function of its inputs and of nothing else: a runtime
//! reads its own configuration, metrics and entry URLs and evaluates the text
//! as its boot module.

use crate::lynx::page::config::PageConfig;

const HOST_MODULE_SPECIFIER: &str = "web-core-wasm-internal:host";

const MAIN_THREAD_BUNDLE_SPECIFIER: &str = "web-core-wasm:main-thread";

const MTS_CHUNK_IMPORTS: &[&str] = &[
  "__Card__",
  "lynx",
  "console",
  "SystemInfo",
  "__globalProps",
  "NativeModules",
  "_AddEventListener",
  "_ReportError",
  "_SetSourceMapRelease",
  "__OnLifecycleEvent",
  "__LoadLepusChunk",
  "__LoadStyleSheet",
  "__AdoptStyleSheet",
  "__CreatePage",
  "__CreateElement",
  "__CreateWrapperElement",
  "__CreateText",
  "__CreateImage",
  "__CreateView",
  "__CreateScrollView",
  "__CreateRawText",
  "__CreateList",
  "__CreateFrame",
  "__AppendElement",
  "__InsertElementBefore",
  "__RemoveElement",
  "__ReplaceElement",
  "__ReplaceElements",
  "__SwapElement",
  "__SetClasses",
  "__SetID",
  "__GetID",
  "__GetTag",
  "__GetChildren",
  "__GetAttributeByName",
  "__GetAttributeNames",
  "__GetElementUniqueID",
  "__SetDataset",
  "__GetDataset",
  "__AddDataset",
  "__SetInlineStyles",
  "__AddInlineStyle",
  "__SetCSSId",
  "__SetAttribute",
  "__UpdateListCallbacks",
  "__AddEvent",
  "__GetEvent",
  "__GetEvents",
  "__SetEvents",
  "__AddEventListener",
  "__RemoveEventListener",
  "__StopPropagation",
  "__StopImmediatePropagation",
  "__CreateEvent",
  "__DispatchEvent",
  "__GetPageElement",
  "__QuerySelector",
  "__QuerySelectorAll",
  "__InvokeUIMethod",
  "__GetComputedStyleByKey",
  "__ElementAnimate",
  "__FlushElementTree",
];

#[must_use]
pub fn import_names() -> String {
  MTS_CHUNK_IMPORTS.join(", ")
}

#[derive(Clone, Copy, Debug)]
pub struct BootModule<'a> {
  pub config: PageConfig,
  pub pixel_ratio: f32,
  pub pixel_width: f32,
  pub pixel_height: f32,
  pub entry: &'a str,
  pub background_entry: Option<&'a str>,
}

fn require(names: &[&str], specifier: &str) -> String {
  let names = names.join(", ");
  format!("const {{ {names} }} = require(\"{specifier}\");")
}

fn dynamic_require(specifier: &str) -> String {
  format!("Promise.resolve().then(() => require({specifier}))")
}

fn boot_imports() -> String {
  const IMPORTS: [&str; 9] = [
    "lynx",
    "__WebCoreWasmConnectBackground",
    "__WebCoreWasmInitializeMTS",
    "__WebCoreWasmProcessInitData",
    "__WebCoreWasmRenderPage",
    "Document",
    "__FlushElementTree",
    "__WebCoreWasmEntryAnswered",
    "__WebCoreWasmRunEntry",
  ];
  format!(
    "{}\n{}\n",
    require(&IMPORTS, MAIN_THREAD_BUNDLE_SPECIFIER),
    require(&["markLoadTiming"], HOST_MODULE_SPECIFIER),
  )
}

fn string_literal(text: &str) -> String {
  serde_json::to_string(text).expect("a string serializes")
}

#[must_use]
pub fn boot_module(inputs: &BootModule<'_>) -> String {
  let &BootModule {
    config:
      PageConfig {
        default_display_linear,
        default_overflow_visible,
        enable_css_selector,
        enable_js_data_processor,
        enable_css_inheritance,
      },
    pixel_ratio,
    pixel_width,
    pixel_height,
    entry,
    background_entry,
  } = inputs;
  let entry = string_literal(entry);
  let background_entry = background_entry.map_or_else(|| "undefined".to_owned(), string_literal);
  let entry_parameters = string_literal(&import_names());
  let imports = boot_imports();
  let worker_class = dynamic_require(&string_literal(MAIN_THREAD_BUNDLE_SPECIFIER));
  format!(
    r#"{imports}
const config = {{
  defaultDisplayLinear: {default_display_linear},
  defaultOverflowVisible: {default_overflow_visible},
  enableCssSelector: {enable_css_selector},
  enableJSDataProcessor: {enable_js_data_processor},
  enableCssInheritance: {enable_css_inheritance},
}};

// The realm's document, created out of that configuration and held by this
// exported binding for the realm's life. Nothing in the realm releases it: it
// goes when the realm does. The view's own resources — its metrics, its fonts,
// its style pool and its author stylesheets — stay on the host side; the
// first flush below mounts the author sheets, in listed order, before the
// document is styled.
exports.document = new Document(config);

__WebCoreWasmInitializeMTS({{
  enableJSDataProcessor: config.enableJSDataProcessor,
  systemInfo: {{pixelRatio: {pixel_ratio}, pixelWidth: {pixel_width}, pixelHeight: {pixel_height}}},
  entryParameters: {entry_parameters},
}});
// React's entry clears lynx.__initData during initialization. The host's
// first-screen argument belongs to boot, independently of that mutable slot.
let data = lynx.__initData;

// The entry, by the URL the view named it by. A task of the view's owner
// completes this module from the answer the view asked for before this realm
// opened, answered from the response URL the fetcher gave, so this import
// asks the fetcher for nothing, and names the card — the view's card URL, or
// else that response URL — as `__Card__` before the entry's body runs.
//
// The entry is app code. What its evaluation throws is raised again as a
// rejection nothing handles, which the checkpoint of this entry into the
// realm reports, and boot goes on past it: the BTS is connected, the page
// rendered and flushed, as a native MTS renders a page whose script threw.
//
// The view's load begins here (`loadBundleStart`, `vmExecuteStart`), and
// ends at the first flush after the render below.
markLoadTiming("vmExecuteStart", {entry});
try {{ await __WebCoreWasmEntryAnswered(); __WebCoreWasmRunEntry({entry}); }} catch (error) {{ void Promise.reject(error); }}
markLoadTiming("vmExecuteEnd");
const {{ __WebCoreWasmBackgroundWorker, __WebCoreWasmWorkerKey }} = await {worker_class};
data = __WebCoreWasmProcessInitData(data);
// The BTS's own entry, by the URL the view named it by, is the BTS's to
// import: this call posts that URL to the BTS in the `initialize` message,
// and queues the `start` that has the BTS load it.
const background = __WebCoreWasmBackgroundWorker();
__WebCoreWasmConnectBackground(background, data, {background_entry}, __WebCoreWasmWorkerKey(background));

// In the same job as the connect, so what the render sends reaches the BTS
// before that `start`. Queue the flush after jobs already scheduled by the
// lifecycle hooks.
__WebCoreWasmRenderPage(data);
await Promise.resolve().then(() => __FlushElementTree());
"#
  )
}

#[cfg(test)]
mod tests {
  use super::{BootModule, boot_module};
  use crate::lynx::page::config::STANDARD_PAGE_CONFIG;

  #[test]
  fn the_boot_module_runs_the_entry_as_a_function_body() {
    let body = boot_module(&BootModule {
      config: STANDARD_PAGE_CONFIG,
      pixel_ratio: 2.0,
      pixel_width: 750.0,
      pixel_height: 1334.0,
      entry: "app:///root.js",
      background_entry: None,
    });
    assert!(body.starts_with("const { lynx, "), "{body}");
    assert!(body.contains("entryParameters: \"__Card__, lynx, "));
    assert!(body.contains(
      "try { await __WebCoreWasmEntryAnswered(); __WebCoreWasmRunEntry(\"app:///root.js\"); }"
    ));
    assert!(body.contains("exports.document = new Document(config);"));
    assert!(body.contains("__WebCoreWasmConnectBackground(background, data, undefined, "));
  }
}
