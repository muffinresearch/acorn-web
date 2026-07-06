# Localization and icons

Two Firefox features need more than a path rewrite, because the platform does
work that a plain browser does not. Firefox loads Fluent localization
automatically, and it colors SVG icons through a proprietary CSS property.
This document covers how the pipeline replaces both.

## Localization

Inside Firefox, a component declares a `.ftl` file and the platform loads it.
`document.l10n` then translates elements tagged with `data-l10n-id`. Outside
Firefox, none of that exists. The goal is for a component to render readable
English with no setup, while still letting an app opt into full localization.

### FTL injection into stories

`js-transforms/stories-ftl-inject.js` handles the Storybook side. When a story
file is transformed, it:

1. Derives the component name from the filename (e.g. `moz-badge.stories.mjs`
   → `mozBadge.ftl`).
2. Reads the matching FTL file from the Firefox locale directory
   (`toolkit/locales/en-US/toolkit/global/`).
3. Appends the FTL content to the story's `parameters.fluent` string, so
   Storybook's Fluent addon picks up the right strings automatically.

Duplicate lines are skipped so running the transform twice is safe.

### Guarding Firefox localization APIs

`js-transforms/guards.js` adjusts the component itself:

- **`removeMozXulStatements`** removes `MozXULElement.insertFTLIfNeeded(...)`
  calls entirely. Components no longer auto-load their own localization outside
  Firefox.
- **`guardDocumentL10n`** wraps `document.l10n.*` expression statements in `if
  (document.l10n) { ... }`. When no localization is configured, the component
  falls back to the English strings already present in its markup rather than
  throwing.

## Icons

Firefox colors monochrome SVG icons with `-moz-context-properties: fill`, which
lets an icon inherit its color from surrounding CSS. No other browser supports
this. The cross-browser replacement renders the SVG as a CSS `mask-image` and
fills it with `background-color`, so the icon still follows the text color.

The conversion touches three things:

### 1. SVG files

`svg-transform.js` rewrites `fill="context-fill"` to `fill="black"` and
evaluates `@media -moz-pref()` blocks in any `<style>` sections. This gives a
solid black shape that `mask-image` can use as its mask.

These transforms are exposed as standalone exports (`applySvgContextFill`,
`stripMozPref`, `transformSvgContent`) so that JS and CSS plugins can apply them
when emitting SVG assets inline.

### 2. CSS

`css-transforms/icon-property-transform.js` is a PostCSS plugin that converts
the `-moz-context-properties` pattern rule by rule:

- `background-image: url(*.svg)` → `mask-image` + `-webkit-mask-image` (with
  background-size/repeat/position mapped to mask-* equivalents).
- `content: url(*.svg)` → empty content + `mask-image` approach.
- `fill` color → `background-color` (since the icon is now a mask, not an
  image).
- `stroke` and `fill-opacity` → removed (not applicable to masks).
- `-moz-context-properties` declaration → removed.

This plugin runs as PostCSS rather than a syntax-tree visitor because
`-moz-context-properties` is a custom property that PostCSS models as a plain
declaration. The same transform also runs over `css` tagged templates in JS via
`js-transforms/inline-css-icon-props.js`.

### 3. Markup

`mask-image` lives on an element's background rather than an `<img>` `src`, so
`<img>` elements cannot carry the style directly. `js-transforms/img-to-acorn-icon.js`
replaces `<img>` with `<acorn-icon>` inside `html` tagged templates and updates
CSS selectors that target `img` to also target `acorn-icon`.

### The `<acorn-icon>` element

`virtual:acorn-icon.mjs` is a virtual module provided by `js-transform.js`. It
is the `<acorn-icon>` custom element written to
`dist/dependencies/acorn-icon.mjs`. It:

- Accepts `src`, `width`, and `height` attributes.
- Renders the SVG path as `mask-image: url(src)` on a `::before` pseudo-element
  inside a Shadow DOM.
- Inherits its color from `background-color: currentColor` on the host, so the
  icon follows whatever color the surrounding CSS sets.

Every extracted component that uses icons ends up referencing the same
`acorn-icon.mjs`, giving one consistent cross-browser icon rendering path.
