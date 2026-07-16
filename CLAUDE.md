# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Documentation

When making changes to the pipeline or plugins, update `docs/` to match. The docs are split by topic:

- `docs/pipeline.md` — plugin order, inputs, output layout
- `docs/resolution.md` — chrome URL resolution, component discovery
- `docs/transforms.md` — JS and CSS transform details
- `docs/localization-and-icons.md` — Fluent and icon handling

Update whichever sections are affected. Keep file paths and behaviour descriptions accurate — stale docs are worse than no docs.

## Project Overview

Acorn Web extracts Firefox's `moz-*` web components and transforms them into standalone web components usable outside Firefox. It consists of a Vite build pipeline (`src/vite-plugins/`) and a Storybook frontend for viewing the extracted components.

## Commands

### Build (transformation)

```bash
# Requires a local Firefox source checkout with a built objdir
FIREFOX_ROOT=~/code/firefox npm run build

# Optional: point to a specific chrome-map.json (otherwise auto-detected from obj-*/chrome-map.json)
FIREFOX_ROOT=~/code/firefox CHROME_MAP_PATH=obj-x86_64-apple-darwin/chrome-map.json npm run build
```

If `chrome-map.json` doesn't exist yet in the objdir, generate it from the Firefox checkout:

```bash
./mach build-backend --backend=ChromeMap
```

### Storybook (component viewer)

```bash
npm install                    # Install JS dependencies
npm run storybook              # Dev server on port 6006
npm run build-storybook        # Build static Storybook
```

### Quality checks

```bash
npm test                       # Run the Vitest suite
npm run typecheck              # tsc --noEmit, type-checks JSDoc across src/vite-plugins/
npm run lint                   # ESLint
npm run format                 # Prettier — write formatting fixes
npm run format:check           # Prettier — check only, no writes
```

## Architecture

### Transformation Pipeline (`src/vite-plugins/`)

`vite.build.js` is the entry point. It runs Vite in library mode with Rollup's `preserveModules` to mirror the Firefox source tree structure in `dist/`. The pipeline runs as Vite plugins in this order:

1. **Chrome resolver** (`chrome-resolver.js`, `chrome-map-parser.js`) — Resolves `chrome://` and `resource://` URLs to filesystem paths using `chrome-map.json` from the Firefox objdir. Runs as a `pre` plugin so it intercepts imports before other plugins. `resource://gre/modules/*` XPCOM modules are marked unresolvable (external). `lit.all.mjs` is marked external (Storybook's viteFinal alias handles it).

2. **SVG transform** (`svg-transform.js`) — Rewrites `fill="context-fill"` → `fill="black"` and evaluates `@media -moz-pref("pref.name")` blocks using a bracket-matching algorithm. Exposed as standalone exports (`applySvgContextFill`, `stripMozPref`, `transformSvgContent`) for use by JS and CSS plugins when emitting SVG assets.

3. **CSS transform** (`css-transform.js`) — Transforms CSS files via a PostCSS pipeline:
   - `createMozPrefPlugin` — Evaluates `@media -moz-pref()` blocks (keeps enabled branch, removes disabled)
   - `iconPropertyPlugin` (`css-transforms/icon-property-transform.js`) — Converts `-moz-context-properties` + `background-image: url(*.svg)` to cross-browser `mask-image` with `-webkit-` prefix
   - `createChromeUrlRewriter` (`css-transforms/chrome-url-rewriter.js`) — Rewrites `url(chrome://...)` to relative paths (standalone CSS) or base64 data URIs (CSS-in-JS / Shadow DOM)
   - `chrome-import-inliner.js` — Handles `@import url(chrome://...)` rules: inlines recursively for CSS-in-JS, or resolves + emits as dist assets for standalone CSS
   - Standalone stylesheets are emitted directly in `buildStart` (not via Rollup inputs) to bypass Vite's internal CSS module pipeline.

4. **JS transform** (`js-transform.js`) — Orchestrates all JS transforms in sequence:
   1. `injectStoriesFtl` — Injects component-specific FTL content into story `parameters.fluent` strings
   2. `inlineCss` — Inlines `<link rel="stylesheet">` in html`` templates as Lit `static styles = [css\`...\`]`
   3. `transformImgToAcornIcon` — Renames `<img>` → `<acorn-icon>` in html`` templates and updates CSS selectors
   4. `transformIconTemplateImports` — Rewrites `src=` / `iconsrc=` chrome:// URLs in html`` templates to `import.meta.ROLLUP_FILE_URL_*` references (resolved to relative paths at bundle time)
   5. `guardCustomElements` — Wraps `customElements.define("x", X)` in an existence check
   6. `removeMozXulStatements` — Removes `MozXULElement.insertFTLIfNeeded(...)` calls
   7. `guardDocumentL10n` — Wraps `document.l10n.*` calls in `if (document.l10n) { ... }`
   8. `inlineCssIconProps` — Applies icon property transform to `-moz-context-properties` in css`` tagged templates
   9. `rewriteRemainingChromeUrls` — Final sweep for any remaining chrome:// / resource:// URLs in string literals and CSS-in-JS
   - Also provides a virtual `virtual:acorn-icon.mjs` module (the `<acorn-icon>` custom element with Shadow DOM styles)
   - Panel-list import is injected for components that query it by `localName`
   - Uses recast + @babel/parser for AST manipulation (strict mode disabled for Firefox source)

5. **Codegen** (`codegen.js`) — Discovers component entry points via glob and generates a root `index.mjs` re-exporting all components in `generateBundle`.

6. **Docs** (`docs.js`) — Converts `.stories.md` files to Storybook-compatible MDX: transforms fenced story blocks to JSX, rewrites HTML attributes (`class→className`, `for→htmlFor`), rewrites chrome:// URLs, and injects FTL content into Meta parameters.

### Key Implementation Patterns

- **Chrome URL resolution**: `chrome-map.json` (from the Firefox objdir) maps `chrome://` prefixes through alias chains and source maps to actual filesystem paths. Sorted longest-prefix-first for greedy matching.
- **Icon transform pipeline**: SVGs get `context-fill` → `fill="black"` rewrite. CSS `-moz-context-properties` + `background-image: url(*.svg)` becomes `mask-image` with `-webkit-` prefix. JS `<img>` in html`` templates becomes `<acorn-icon>`. CSS-in-JS uses base64 data URIs because relative paths break in Shadow DOM.
- **CSS inlining**: Position-based class lookup (walk AST to build classBody→superClassName map) is used instead of `parentPath` walk to avoid recast limitations.
- **Asset deduplication**: Both CSS and JS plugins share a `makeDeduplicatedEmitFile` wrapper (`utils.js`) to prevent Rollup duplicate-asset warnings when the same icon is referenced from multiple components.
- **Sentinel strategy** (img-to-acorn-icon): Expression boundaries in html`` templates are replaced with unique sentinel strings before parse5 sees the HTML, so tag matching works across expression boundaries.

### Storybook (`.storybook/`)

- Reads stories from `dist/components/**/*.stories.mjs` (generated by the build)
- Framework: `@storybook/web-components-vite` (Storybook 9)
- Custom addons:
  - `addon-fluent/` — Mozilla Fluent localization with pseudo-localization support
  - `addon-component-status/` — Tracks component extraction status

### Output (`dist/`, gitignored)

The `package.json` exports components, styles, and assets from `dist/` as ES modules with `sideEffects: false`.

```
dist/
  components/moz-*/       # Extracted moz-* web components
  components/panel-list/  # Non-moz widget dependency
  dependencies/           # Shared libraries + virtual modules (acorn-icon, lit-utils, etc.)
  assets/icons/           # Emitted SVG icon assets
  assets/                 # Stylesheets mirroring Firefox source tree structure
  index.mjs               # Re-exports all components
  docs/                   # Generated MDX documentation
```
