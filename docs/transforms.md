# Rewriting JavaScript and CSS

Once files are resolved, the transform plugins rewrite every Firefox-specific
pattern to a standard-web equivalent. This document covers the JavaScript and
CSS transforms. Localization and icon rewrites have their own quirks and live in
[localization-and-icons.md](./localization-and-icons.md).

## JavaScript

The JS pipeline lives in `src/vite-plugins/js-transform.js` and
`src/vite-plugins/js-transforms/`. All transforms use
[recast](https://github.com/benjamn/recast) + `@babel/parser` for AST
manipulation (strict mode disabled, since Firefox source is non-strict).

### Transform sequence

The transforms run in this order for every `.mjs` / `.js` file:

1. **FTL injection** (`js-transforms/stories-ftl-inject.js`) — Detects story
   files and appends component-specific FTL content to their
   `parameters.fluent` string, so Storybook's Fluent addon picks up the right
   strings without any manual setup.

2. **CSS inlining** (`js-transforms/css-inline.js`) — Finds `<link
rel="stylesheet">` tags inside `html` tagged templates and inlines them as
   Lit `static styles = [...(Super.styles ?? []), css\`...\`]`class properties.
The inlined CSS is transformed (icon property + chrome URL rewrites) before
injection. A position-based class lookup builds the classBody→superClassName
map —`parentPath` walking is avoided due to recast limitations.

3. **img → acorn-icon** (`js-transforms/img-to-acorn-icon.js`) — Renames
   `<img>` to `<acorn-icon>` inside `html` templates and updates CSS selectors
   to target both (`img, acorn-icon`). Expression boundaries are handled by
   temporarily replacing them with unique sentinel strings before passing the
   HTML to parse5, so tag matching works across template literal expressions.
   Injects a `virtual:acorn-icon` import.

4. **Icon template imports** (`js-transforms/icon-template-import.js`) —
   Rewrites `src=` and `iconsrc=` attributes in `html` templates that contain
   `chrome://` icon URLs. Each SVG is read, transformed (context-fill rewrite +
   moz-pref evaluation), and emitted as a dist asset. The attribute value is
   replaced with `import.meta.ROLLUP_FILE_URL_<id>`, which Rollup resolves to
   the correct relative URL at bundle time.

5. **Guards** (`js-transforms/guards.js`) — Three AST transforms:
   - Wraps `customElements.define("x", X)` in `if (!customElements.get("x"))
{ ... }` so importing a component twice does not throw.
   - Removes `MozXULElement.insertFTLIfNeeded(...)` calls entirely (components
     no longer auto-load localization).
   - Wraps `document.l10n.*` expression statements in `if (document.l10n) {
... }` so the component renders in English when no localization is
     configured.

6. **CSS icon props in templates** (`js-transforms/inline-css-icon-props.js`)
   — Applies the icon property transform (PostCSS-based) to `css` tagged
   templates that contain `-moz-context-properties`, so inline styles get the
   same `mask-image` conversion as external CSS files.

7. **Remaining chrome URL rewrite** (`js-transforms/rewrite-chrome-urls.js`) —
   A final linear scan for any `chrome://` or `resource://` URLs still present
   in string literals or CSS-in-JS after earlier passes (e.g. a stylesheet
   path assigned to a variable rather than used as a literal `<link href="...">`,
   as in `panel-list.mjs`). SVGs are emitted as assets and replaced with
   `import.meta.ROLLUP_FILE_URL_*`; CSS files are run through the same
   `@import`/icon-property/`url()` transform pipeline standalone stylesheets
   get (so a nested `@import url("chrome://...")` inside the referenced CSS
   resolves too) before being emitted and replaced with relative paths;
   unresolvable URLs are left in place with a console warning.

### Virtual module

`js-transform.js` provides a virtual `virtual:acorn-icon.mjs` module via
Vite's `resolveId` / `load` hooks. This is the `<acorn-icon>` custom element,
which renders SVGs as `mask-image` so they inherit color from the parent. See
[localization-and-icons.md](./localization-and-icons.md).

### Asset deduplication

Both the JS and CSS plugins can emit the same SVG icon when multiple components
reference it. `utils.js` exports `makeDeduplicatedEmitFile` which wraps Rollup's
`emitFile` to skip duplicates by filename, suppressing the resulting Rollup
warning.

## CSS

The CSS pipeline lives in `src/vite-plugins/css-transform.js` and
`src/vite-plugins/css-transforms/`. It uses [PostCSS](https://postcss.org/) for
declaration-level transforms.

### PostCSS pipeline

Three PostCSS plugins run in order:

1. **`createMozPrefPlugin`** — Evaluates `@media -moz-pref("pref.name")` blocks.
   If the pref is in the `mozPrefs` map and set to `true`, the block's contents
   are kept and the `@media` wrapper removed. Otherwise the whole block is
   dropped. This strips Firefox-specific feature-flag guards at build time.

2. **`iconPropertyPlugin`** (`css-transforms/icon-property-transform.js`) —
   Converts the `-moz-context-properties` icon coloring pattern to a
   cross-browser `mask-image` approach. See
   [localization-and-icons.md](./localization-and-icons.md).

3. **`createChromeUrlRewriter`** (`css-transforms/chrome-url-rewriter.js`) —
   Rewrites `url(chrome://...)` declarations. Behavior differs by context:
   - **Standalone CSS** (emitted as a dist asset): resolves the URL to a
     filesystem path, emits the file as an asset, and rewrites to a relative
     path.
   - **CSS-in-JS** (inlined into a component's Shadow DOM): emits the file as
     an asset but uses a base64 data URI instead, because relative paths do not
     work inside Shadow DOM.

### @import handling (`css-transforms/chrome-import-inliner.js`)

`@import url(chrome://...)` rules are handled separately from `url()` values,
because they import whole files rather than reference assets.

Two modes:

- **Inline mode** (`inlineChromeAtImports`) — Used for CSS-in-JS. The imported
  file is read and its content substituted for the `@import` rule, recursively.
  Shadow DOM cannot use `@import`, so the whole dependency tree must be inlined.
- **Emit mode** (`emitAndRewriteChromeAtImports`) — Used for standalone CSS
  files. The imported file is transformed and emitted as a dist asset, and the
  `@import` URL is rewritten to a relative path. This mirrors the Firefox source
  tree structure in `dist/assets/`.

Both modes track seen files to prevent infinite recursion.

### Standalone stylesheet handling

Standalone stylesheets (those listed in `stylesheetGlobs` in `vite.build.js`)
are not added to the Rollup input map. Instead, `css-transform.js` processes
them directly in its `buildStart` hook and emits them as assets via
`this.emitFile`. This avoids Vite's internal CSS module pipeline, which would
treat them as CSS modules and transform them incorrectly.
