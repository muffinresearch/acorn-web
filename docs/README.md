# Docs

How Acorn Web turns Firefox `moz-*` components into standalone web components.

Read in order:

1. [pipeline.md](./pipeline.md) starts here. The whole pipeline at a glance:
   the plugins, the order they run, and the `dist/` output.
2. [resolution.md](./resolution.md) covers URL resolution: how `chrome://` and
   `resource://` URLs map to real source files via `chrome-map.json`.
3. [transforms.md](./transforms.md) covers the rewrites: how JS and CSS are
   made to work outside Firefox.
4. [localization-and-icons.md](./localization-and-icons.md) covers the two
   features that need special handling: Fluent localization and colorable icons.

The flow: `pipeline` is the map, `resolution` is how files are found,
`transforms` is how they are rewritten, and `localization-and-icons` is the two
hard cases the rewrite hands off to.
