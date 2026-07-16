// @ts-check
// Shared test doubles for the chrome:// / resource:// resolver interface
// (see chrome-map-parser.js's ChromeMapResolver typedef).

/**
 * @param {Record<string, string>} map
 * @returns {import('./chrome-map-parser.js').ChromeMapResolver}
 */
export function makeResolverStub(map) {
  return {
    isInternalUrl: (url) =>
      url.startsWith("chrome://") || url.startsWith("resource://"),
    resolveUrl: (url) => map[url] ?? null,
  };
}
