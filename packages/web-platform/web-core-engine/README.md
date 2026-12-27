# web-core-engine

The document crate of the experimental web runtime: a tree of a subset of the
W3C DOM (shadow trees, custom elements, the top layer), the style cascade over
the patched stylo of `web-core-style-engine`, box and text layout through
`web-core-layout`, animations, scrolling, editing state, events, and the visual
order that `content-visibility: auto` reads.

The crate draws nothing. A host creates and places its own elements from what
the document answers. It names the engine through the public module `link`.

`lynx` is the Lynx layer over this generic document engine: the built-in
elements with their UA style sheet, and in `lynx::page` the page configuration
and the contract with the runtime's script. It uses the engine through `link`.

## Tests

From the repository root:

```sh
packages/web-platform/web-core-style-engine/scripts/prepare-stylo.sh
cargo test -p web-core-engine --all-features
```

The tests read the fonts of `packages/web-platform/web-core-layout/tests/fixtures`.
`tests/fixtures/composite_animations.json` is written by a test when
`WEB_CORE_ENGINE_UPDATE_FIXTURES` is set. The `layout-test-utils` feature adds
functions for tests and benchmarks only.

```sh
cargo bench -p web-core-engine --all-features
```
