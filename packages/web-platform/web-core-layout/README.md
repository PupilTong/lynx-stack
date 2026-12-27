# web-core-layout

The layout crate of the experimental web runtime: CSS flexbox, CSS grid, grid
lanes (`display: grid-lanes`), Lynx's `display: linear` and
`display: relative`, and text layout on parley.

The crate holds no document. A host implements `tree::LayoutTree` over its own
tree, answers style queries through the traits in `style`, and stores the
results. The style values are stylo's computed values, so the crate builds
against the patched stylo of `web-core-style-engine`.

## Tests

From the repository root:

```sh
packages/web-platform/web-core-style-engine/scripts/prepare-stylo.sh
cargo test -p web-core-layout --all-features
```

The unit tests use the mock tree in `tests/support` and the fonts in
`tests/fixtures`, whose sources and licences are listed there. The
`layout-test-utils` feature adds functions for tests and benchmarks only.

```sh
cargo bench -p web-core-layout --all-features
```
