# Finding files: URL resolution

Before anything can be transformed, the pipeline has to resolve where source
files actually live on disk. Firefox components rarely import by real path —
they use abstract URLs like `chrome://global/skin/button.css` or
`resource://gre/modules/foo.mjs`. These namespaces are wired up during the
Firefox build and do not map to disk in any obvious way. To extract a component,
the build must reverse that mapping.

## The chrome map

`chrome-map.json` is produced during a Firefox build. It records how the build
wires URLs to artifacts. The file has three top-level arrays:

- **`prefixMap`** — maps URL prefixes to bundle paths. A bundle path can itself
  be another `chrome://` URL, so resolution can chain.
- **`aliasMap`** — redirects one URL prefix to another. The resolver follows
  alias chains recursively, with a depth limit to guard against cycles.
- **`sourceMap`** — maps build-output (objdir) paths back to original source
  tree paths.

## The chrome map resolver

`src/vite-plugins/chrome-map-parser.js` loads `chrome-map.json` and exposes a
`createChromeMapResolver(firefoxRoot, chromeMapPath)` factory that returns a
resolver object.

Resolution for a given URL proceeds in three steps:

1. **Alias resolution.** The alias map is checked for a matching prefix. If
   found, the URL is rewritten and the process restarts (up to 10 hops to
   prevent cycles).
2. **Prefix lookup.** The prefix map is searched longest-prefix-first for a
   match. The matched prefix is stripped and the remainder appended to the
   bundle path. If the resulting path is another `chrome://` URL, resolution
   recurses.
3. **Source lookup.** The resolved objdir path is looked up in the source map
   to find the actual source file. The absolute filesystem path is returned.

If no mapping is found the resolver returns `null`.

## The resolver plugin

`src/vite-plugins/chrome-resolver.js` wraps the chrome map resolver as a Vite
plugin (enforced `pre` order). Its `resolveId` hook intercepts any module ID
that starts with `chrome://` or `resource://` and asks the resolver for the
real path.

Two special cases short-circuit resolution:

- `lit.all.mjs` — marked external. Storybook's `viteFinal` config provides an
  alias for this.
- `resource://gre/modules/*` — marked unresolvable. These are privileged XPCOM
  modules that have no source counterpart.

## Component and stylesheet discovery

Component discovery happens in `vite.build.js` via `buildInput()` from
`codegen.js`. It globs the `componentGlobs` patterns against `FIREFOX_ROOT` and
builds a Rollup input map. Story files (`.stories.mjs`) are included as
separate entry points so they are not bundled into the component modules.

Extra widget dependencies that are not statically imported (currently
`panel-list`) are added explicitly to the input map so Rollup can include them
and the import-injection transform works.

Standalone stylesheets are globbed separately in `vite.build.js` and emitted
directly by the CSS transform plugin's `buildStart` hook — they bypass the
Rollup input map entirely because Vite's internal CSS pipeline would process
them incorrectly as CSS modules.
