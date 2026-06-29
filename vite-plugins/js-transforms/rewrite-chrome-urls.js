// @ts-check
// Final sweep: rewrites any remaining chrome:// or resource:// URLs in JS source.
// Handles URLs in JS string literals, CSS-in-JS, and other contexts not
// covered by the earlier AST-based transforms.

import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {string} code
 * @param {string} id - absolute path of the JS file being transformed
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {(opts: { type: 'asset', fileName: string, source: string }) => string} emitFile
 * @param {string} [firefoxRoot] - used to derive collision-safe output paths for emitted CSS assets
 * @returns {string}
 */
export function rewriteRemainingChromeUrls(code, id, resolver, emitFile, firefoxRoot) {
  if (!code.includes('chrome://') && !code.includes('resource://')) return code;

  let result = '';
  let i = 0;

  while (i < code.length) {
    const chromeIdx = code.indexOf('chrome://', i);
    const resourceIdx = code.indexOf('resource://', i);

    let urlStart = -1;
    if (chromeIdx >= 0 && (resourceIdx < 0 || chromeIdx <= resourceIdx)) urlStart = chromeIdx;
    else if (resourceIdx >= 0) urlStart = resourceIdx;

    if (urlStart === -1) {
      result += code.slice(i);
      break;
    }

    result += code.slice(i, urlStart);
    i = urlStart;

    // Collect the full URL: stops at whitespace, quotes, parens, angle brackets, backtick
    let end = i;
    while (end < code.length && !/[\s"'`()>}]/.test(code[end])) end++;

    const url = code.slice(i, end);

    // Skip bare protocol references with no path (e.g. "chrome://" in comments/JSDoc)
    const protocolEnd = url.indexOf('://') + 3;
    if (protocolEnd >= url.length) {
      result += url;
      i = end;
      continue;
    }

    // Strip fragment/query before lookup, re-append after
    const sepIdx = url.search(/[?#]/);
    const base = sepIdx >= 0 ? url.slice(0, sepIdx) : url;
    const suffix = sepIdx >= 0 ? url.slice(sepIdx) : '';

    const resolved = resolver.resolveUrl(base);
    let nextI = end;

    if (resolved) {
      if (resolved.endsWith('.svg')) {
        // Inline SVG as a plain data URL string — not wrapped in new URL() so
        // Vite's dev server won't try to re-resolve it as a relative path.
        const source = fs.readFileSync(resolved, 'utf8');
        const transformed = source
          .replace(/fill="context-fill[^"]*"/g, 'fill="black"')
          .replace(/\s*fill-opacity="context-fill-opacity"/g, '');
        result += `data:image/svg+xml,${encodeURIComponent(transformed)}${suffix}`;
      } else if (resolved.endsWith('.css')) {
        // Emit CSS as an asset and replace the surrounding string literal with
        // import.meta.ROLLUP_FILE_URL_<id>. Rollup resolves this to a proper
        // relative URL at bundle time, so link.href resolves correctly at runtime.
        const source = fs.readFileSync(resolved, 'utf8');
        // Use a path that mirrors the Firefox source tree to avoid collisions between
        // CSS files with the same basename from different directories.
        const cssFileName = firefoxRoot
          ? `assets/${path.relative(firefoxRoot, resolved)}`
          : `assets/css/${path.basename(resolved)}`;
        const referenceId = emitFile({ type: 'asset', fileName: cssFileName, source });

        // If the chrome:// URL was inside a string literal (preceded by a quote),
        // replace the entire string literal (including quotes) with the expression.
        const quoteChar = result.length > 0 ? result[result.length - 1] : '';
        if ((quoteChar === '"' || quoteChar === "'" || quoteChar === '`') && code[end] === quoteChar) {
          result = result.slice(0, -1); // remove the opening quote already appended
          result += 'import.meta.ROLLUP_FILE_URL_' + referenceId + suffix;
          nextI = end + 1; // skip the closing quote
        } else {
          result += 'import.meta.ROLLUP_FILE_URL_' + referenceId + suffix;
        }
      } else {
        const rel = './' + path.relative(path.dirname(id), resolved).replace(/\\/g, '/');
        result += rel + suffix;
      }
    } else {
      throw new Error(`chrome-resolver: no mapping for ${url} in ${id}`);
    }
    i = nextI;
  }

  return result;
}
