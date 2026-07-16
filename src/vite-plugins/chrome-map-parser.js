// @ts-check
// Loads chrome-map.json and resolves chrome:// / resource:// URLs to filesystem paths.
// Port of src/utils/chrome_map_resolver.rs.
//
// chrome-map.json structure: [prefixMap, aliasMap, sourceMap]
//   prefixMap:  { "chrome://global/skin/": ["chrome/toolkit/skin/classic/global"] }
//   aliasMap:   { "chrome://global-one/skin/": "chrome://global/skin/" }
//   sourceMap:  { "chrome/toolkit/skin/classic/global/icon.svg": ["toolkit/themes/shared/icon.svg"] }

import fs from "node:fs";
import path from "node:path";

/**
 * @typedef {Object} ChromeMapResolver
 * @property {(url: string) => boolean} isInternalUrl
 * @property {(url: string) => string | null} resolveUrl
 */

/**
 * Formats a consistent "no mapping" message for an unresolvable chrome://
 * or resource:// URL. The most common cause is a chrome-map.json that
 * predates the file being added, so this points at the fix directly.
 * @param {string} url
 * @param {string} context - e.g. "imported from foo.css" or "in foo.mjs"
 * @returns {string}
 */
export function noMappingMessage(url, context) {
  return (
    `chrome-resolver: no mapping for ${url} ${context}. ` +
    "If this file was added recently, regenerate chrome-map.json by running " +
    "`./mach build-backend --backend=ChromeMap` in your Firefox checkout."
  );
}

/**
 * @param {string} firefoxRoot
 * @param {string} chromeMapPath  Absolute path to chrome-map.json
 * @returns {ChromeMapResolver}
 */
export function createChromeMapResolver(firefoxRoot, chromeMapPath) {
  const raw = JSON.parse(fs.readFileSync(chromeMapPath, "utf8"));

  // prefixMap: sorted by prefix length descending for longest-match-first
  /** @type {Array<[string, string]>} */
  const prefixMap = Object.entries(raw[0])
    .flatMap(([prefix, bundles]) => {
      const bundle = Array.isArray(bundles) ? bundles[0] : bundles;
      return bundle ? [/** @type {[string, string]} */ ([prefix, bundle])] : [];
    })
    .sort((a, b) => b[0].length - a[0].length);

  // aliasMap: { url → url }
  /** @type {Record<string, string>} */
  const aliasMap = Object.fromEntries(
    Object.entries(raw[1]).map(([k, v]) => [
      k,
      typeof v === "string" ? v : v[0],
    ])
  );

  // sourceMap: { objdir_path → source_path }
  /** @type {Record<string, string>} */
  const sourceMap = {};

  // Some sourceMap entries register a whole directory rather than individual
  // files (from a jar.mn flat-package directive), keyed with a trailing `*`
  // or `**` on both sides, e.g.
  //   "dist/bin/.../profiles/assets/*": ["browser/components/profiles/content/assets/*"]
  // These need prefix matching rather than an exact lookup. Sorted longest-prefix-first.
  /** @type {Array<[string, string]>} */
  const wildcardSourceMap = [];

  for (const [key, value] of Object.entries(raw[2])) {
    const sourcePath = Array.isArray(value) ? value[0] : value;
    if (key.endsWith("*")) {
      wildcardSourceMap.push([
        key.replace(/\*+$/, ""),
        sourcePath.replace(/\*+$/, ""),
      ]);
    } else {
      sourceMap[key] = sourcePath;
    }
  }
  wildcardSourceMap.sort((a, b) => b[0].length - a[0].length);

  /**
   * Follow alias chain (max depth 10).
   * @param {string} url
   * @param {number} depth
   * @returns {string}
   */
  function resolveAlias(url, depth = 10) {
    if (depth === 0) {
      throw new Error(`chrome-resolver: alias cycle detected resolving ${url}`);
    }
    const target = aliasMap[url];
    return target ? resolveAlias(target, depth - 1) : url;
  }

  /**
   * Longest-prefix match → source map lookup → absolute filesystem path.
   * @param {string} url
   * @returns {string | null}
   */
  function resolveViaPrefix(url) {
    for (const [prefix, bundlePath] of prefixMap) {
      const suffix = url.startsWith(prefix) ? url.slice(prefix.length) : null;
      if (suffix === null) {
        continue;
      }

      // Bundle path may itself be a chrome:// or resource:// URL — recurse
      if (
        bundlePath.startsWith("chrome://") ||
        bundlePath.startsWith("resource://")
      ) {
        return resolveViaPrefix(`${bundlePath}${suffix}`);
      }

      const objdirPath = `${bundlePath}/${suffix}`;
      return lookupSource(objdirPath);
    }

    // Implicit fallback: resource://gre/ maps to dist/bin/ in the objdir
    if (url.startsWith("resource://gre/")) {
      const suffix = url.slice("resource://gre/".length);
      return lookupSource(`dist/bin/${suffix}`);
    }

    return null;
  }

  /**
   * @param {string} objdirPath
   * @returns {string | null}
   */
  function lookupSource(objdirPath) {
    const sourcePath = sourceMap[objdirPath];
    if (sourcePath) {
      return path.join(firefoxRoot, sourcePath);
    }

    for (const [prefix, sourcePrefix] of wildcardSourceMap) {
      if (objdirPath.startsWith(prefix)) {
        const suffix = objdirPath.slice(prefix.length);
        return path.join(firefoxRoot, sourcePrefix + suffix);
      }
    }

    return null;
  }

  return {
    /** @param {string} url */
    isInternalUrl(url) {
      return url.startsWith("chrome://") || url.startsWith("resource://");
    },

    /**
     * Resolve a chrome:// or resource:// URL to an absolute filesystem path.
     * Returns null if the URL cannot be resolved.
     * @param {string} url
     * @returns {string | null}
     */
    resolveUrl(url) {
      const resolved = resolveAlias(url);
      return resolveViaPrefix(resolved);
    },
  };
}
