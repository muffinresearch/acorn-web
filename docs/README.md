# Docs

How `mozcomp` turns Firefox `moz-*` components into standalone web components.

Read in order:

1. [pipeline.md](./pipeline.md) starts here. The whole pipeline at a glance: the
   stages, the order they run, and the `dist/` output.
2. [resolution.md](./resolution.md) covers the first half: finding files,
   resolving `chrome://` URLs, and building the dependency graph.
3. [transforms.md](./transforms.md) covers the second half: rewriting JS and CSS
   so they work outside Firefox.
4. [localization-and-icons.md](./localization-and-icons.md) covers the two
   features that need special handling: Fluent localization and colorable icons.

The flow: `pipeline` is the map, `resolution` is what happens before the
rewrite, `transforms` is the rewrite, and `localization-and-icons` is the two
hard cases the rewrite hands off to.
