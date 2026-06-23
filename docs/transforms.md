# Rewriting JavaScript and CSS

Once the graph is complete, the writer transforms every kept file before saving
it. Each rewrite has the same shape: take something that only works inside
Firefox and replace it with a standard-web equivalent. This document covers the
JavaScript and CSS transforms. Localization and icon rewrites have their own
quirks and live in [localization-and-icons.md](./localization-and-icons.md).

The writer in [`pipeline/writer.rs`](../src/pipeline/writer.rs) drives this. It
walks the graph, and for each
non-omitted file it calls the JS or CSS transform and writes the result.

## JavaScript

The JS pipeline is in [`src/transform/js.rs`](../src/transform/js.rs). It runs
in two phases. The first
phase operates on the syntax tree using `oxc`. The second phase does string
post-processing for patterns that are hard to express as tree edits.

### AST phase

The tree is parsed once and four transformers run over it in order. They live in
[`src/transform/js_transform/`](../src/transform/js_transform/).

1. **`CssInlineTransformer`**
   ([`css_inline_transform.rs`](../src/transform/js_transform/css_inline_transform.rs))
   handles components that load styles through a `<link rel="stylesheet">` tag in
   an `html` template. Bundlers need styles as a value attached to the class, so
   the transformer removes the link and injects a `static styles` property built
   from the CSS content.
2. **`ImportCssTransformer`**
   ([`import_css_transform.rs`](../src/transform/js_transform/import_css_transform.rs))
   adds the `css` import from Lit when the previous step inlined any styles, since
   the generated `static styles` property uses the `css` tag.
3. **`UrlTransformer`**
   ([`url_transform.rs`](../src/transform/js_transform/url_transform.rs)) rewrites
   every import source. A `chrome://` URL becomes a relative path into `dist/`.
   Default CSS imports get a `?url` suffix so Vite returns the asset URL as a
   string instead of processing it as a CSS module. An import with no known
   mapping is an error, which surfaces gaps in the chrome map early.
4. **`IconTemplateImportTransformer`**
   ([`icon_template_import.rs`](../src/transform/js_transform/icon_template_import.rs))
   finds icon URLs used as attributes inside `html` templates and rewrites them
   to `new URL('./path', import.meta.url).href`, which a bundler can analyze and
   include.

### String phase

After codegen turns the tree back into source, several regex-based passes run:

- Guard `customElements.define` calls with an existence check, so importing a
  component twice does not throw.
- Convert `-moz-context-properties` inside inline `css` templates to the
  `mask-image` approach (see the icons document).
- Replace `<img>` with `<acorn-icon>` in `html` templates.
- Replace any `chrome://` URLs left in plain strings that the AST pass did not
  reach.
- Remove `MozXULElement.insertFTLIfNeeded` calls, since components no longer
  auto-load localization.
- Guard `document.l10n` calls so a component renders in English when no
  localization is set up.

## CSS

The CSS pipeline is in [`src/transform/css.rs`](../src/transform/css.rs). It also
runs in two phases.

### Visitor phase

The stylesheet is parsed with `lightningcss` and two visitors mutate it. Both
live in [`src/transform/css_transform/`](../src/transform/css_transform/).

1. **`UrlReplacer`**
   ([`url_replacer.rs`](../src/transform/css_transform/url_replacer.rs)) rewrites
   every `url()` value from a `chrome://` URL to a relative path. It preserves any
   query string or fragment, so a reference like `icon.svg#star` keeps its
   fragment.
2. **`ImportReplacer`**
   ([`import_replacer.rs`](../src/transform/css_transform/import_replacer.rs))
   rewrites every `@import` URL the same way.

Two `lightningcss` details matter here. Parsing must enable the `NESTING` flag
for nested rules. And a custom `visit_rule` must call `rule.visit_children(self)`
itself, because the visitor does not descend into nested rules automatically. If
it forgets, `url()` references inside `@media` or nested blocks are missed.

### String phase

After the visitors run, `transform_icon_properties`
([`icon_property_transform.rs`](../src/transform/css_transform/icon_property_transform.rs))
converts the
`-moz-context-properties` icon pattern to a cross-browser `mask-image` approach.
This is string-based rather than a visitor, because `-moz-context-properties` is
a custom property that `lightningcss` does not model. A final pass catches any
`chrome://` URL the visitors did not reach. The details are in the icons
document.
