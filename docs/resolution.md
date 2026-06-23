# Finding files and building the graph

Before anything can be transformed, the pipeline has to know which files exist,
where they live on disk, and how they depend on each other. This document covers
URL resolution, path finding, discovery, and the dependency graph.

## Why URL resolution is needed

Firefox code rarely imports a file by its real path. It uses abstract URLs such
as `chrome://global/skin/button.css` or `resource://gre/modules/foo.mjs`. These
namespaces are wired up at build time and do not map to disk in any obvious way.
To extract a component, the tool must reverse that mapping and find the real
source file behind each URL.

## The chrome map resolver

The resolver lives in
[`src/utils/chrome_map_resolver.rs`](../src/utils/chrome_map_resolver.rs). It
reads
`chrome-map.json`, which Firefox produces with
`./mach build-backend --backend ChromeMap`. The file records how the build wires
URLs to artifacts. The resolver decodes it into three lookups:

- `prefix_map` maps URL prefixes to bundle paths. Lookups try the longest prefix
  first, and a bundle path can itself be another `chrome://` URL, so resolution
  can chain.
- `alias_map` redirects one URL to another. The resolver follows alias chains
  recursively, with a depth limit to guard against cycles.
- `source_map` maps build-output paths back to the original source paths.

The entry point is `resolve_url`. Given a `chrome://` or `resource://` URL, it
returns an absolute filesystem path inside the Firefox source tree.

## The path finder

[`src/utils/path_finder.rs`](../src/utils/path_finder.rs) gives the rest of the
pipeline one uniform way to
resolve any import string. Its `get_path(current_file, import_string)` method
handles three cases. A `chrome://` or `resource://` URL goes to the resolver. A
relative path is joined against the importing file's directory and normalized.
Anything else is an error, which catches import formats the tool does not yet
understand.

## Discovery

Discovery turns config globs into the first nodes of the graph. It lives in
[`pipeline/discovery.rs`](../src/pipeline/discovery.rs).

`process_components` globs the `component_paths` patterns and classifies each
match by extension. A `.mjs` file becomes a `JsComponent`. A `.stories.mjs` or
`.story.mjs` file becomes a `JsFile`. Other files become `OpaqueFile`. The
component name comes from the parent directory, so
`toolkit/content/widgets/moz-button/moz-button.mjs` belongs to the `moz-button`
component.

`process_global_stylesheets` globs the `globals_stylesheets` patterns and adds
each match as a `CssFile` targeted at the global styles output.

## The dependency graph

The graph in [`src/dependency_graph.rs`](../src/dependency_graph.rs) is a
directed graph from `petgraph`.
Nodes are files, edges are imports, and each edge keeps the original import
string so it can be rewritten later.

Every node has a file type and a target location. The file type records what
kind of file it is:

- `JsComponent`: a component module.
- `JsFile`: other JavaScript, including stories.
- `CssFile`: a stylesheet.
- `OpaqueFile`: anything else, copied without parsing.

The target location decides where the file goes in `dist/`, or whether it is
emitted at all:

- `Component(name)`: into `components/<name>/`.
- `CssGlobal`: into `styles/`.
- `Asset`: into `assets/`.
- `Dependency`: into `dependencies/`.
- `Omit`: not written, because the file is inlined elsewhere.

## Walking dependencies

The walker in
[`pipeline/dependency_walker.rs`](../src/pipeline/dependency_walker.rs) fills in
the rest of the graph. Its `process_dependencies` function runs a worklist. It starts with the discovered
entry points and a set of already-processed paths.

For each file it pulls off the list, it extracts imports based on the file type.
JavaScript files are parsed for their imports, CSS files for their `@import` and
`url()` references, and opaque files yield nothing. See
[transforms.md](./transforms.md) for the parsers.

Each import is resolved with the path finder, then classified. The target
location follows a few rules:

- CSS imported by a component becomes `Omit`, since that CSS will be inlined into
  the component instead of shipped separately.
- Images such as `.svg`, `.png`, and `.jpg` become `Asset`.
- Everything else becomes `Dependency`.

New files are added to the graph and pushed onto the worklist, so the walk
continues until it reaches every transitive dependency.

The walker also collects every `.ftl` reference it sees and returns the set, so
the Fluent stage knows which locale files to copy.
