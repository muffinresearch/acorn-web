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
    if (cache.has(opts.fileName)) return cache.get(opts.fileName);
    const ref = rawEmitFile(opts);
    cache.set(opts.fileName, ref);
    return ref;
  };
}

/**
 * Depth-first walk over a parse5 node tree.
 * @param {import('parse5').DefaultTreeAdapterMap['parentNode']} node
 * @returns {Generator<import('parse5').DefaultTreeAdapterMap['parentNode']>}
 */
export function* walkParse5(node) {
  yield node;
  for (const child of node.childNodes ?? []) yield* walkParse5(child);
}
