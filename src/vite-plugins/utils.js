// @ts-check
// Shared utilities used across multiple Vite plugins.

/**
 * Wraps a Rollup emitFile function with a deduplication cache.
 * Identical fileNames share a single emission — subsequent calls return the same referenceId.
 * @param {(opts: object) => string} rawEmitFile - bound this.emitFile
 * @param {Map<string, string>} cache - plugin-level Map, cleared in buildStart
 * @returns {(opts: { type: string, fileName: string, source: string }) => string}
 */
export function makeDeduplicatedEmitFile(rawEmitFile, cache) {
  return (opts) => {
    if (cache.has(opts.fileName)) {
      return cache.get(opts.fileName);
    }
    const ref = rawEmitFile(opts);
    cache.set(opts.fileName, ref);
    return ref;
  };
}

/**
 * Depth-first walk over a parse5 node tree. Visits every descendant, including leaf
 * nodes (text/comment) that have no childNodes of their own.
 * @param {import('parse5').DefaultTreeAdapterMap['node']} node
 * @returns {Generator<import('parse5').DefaultTreeAdapterMap['node']>}
 */
export function* walkParse5(node) {
  yield node;
  // @ts-expect-error not every node in the union has childNodes (text/comment don't) —
  // ?? [] already handles that at runtime.
  for (const child of node.childNodes ?? []) {
    yield* walkParse5(child);
  }
}
