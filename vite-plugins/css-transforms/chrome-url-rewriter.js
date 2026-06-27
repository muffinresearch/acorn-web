// @ts-check
// PostCSS plugin: rewrites url(chrome://...) in CSS property values.
// SVG files are inlined as data URIs (making the CSS self-contained for library distribution).
// Other asset types get relative filesystem paths.
// CSS @import chrome:// URLs are handled separately by chrome-import-inliner.js.

import path from 'node:path';
import fs from 'node:fs';

/**
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @returns {import('postcss').Plugin}
 */
export function createChromeUrlRewriter(resolver) {
  return {
    postcssPlugin: 'chrome-url-rewriter',

    Declaration(decl, { result }) {
      if (!decl.value.includes('chrome://') && !decl.value.includes('resource://')) return;

      const fileId = result.opts.from;
      if (!fileId || fileId.startsWith('chrome://') || fileId.startsWith('resource://')) return;

      const replaced = rewriteUrls(decl.value, url => {
        // Strip fragment/query before lookup, re-append after (e.g. rating-star.svg#empty)
        const sepIdx = url.search(/[?#]/);
        const base = sepIdx >= 0 ? url.slice(0, sepIdx) : url;
        const suffix = sepIdx >= 0 ? url.slice(sepIdx) : '';

        const resolved = resolver.resolveUrl(base);
        if (!resolved) {
          if (resolver.isInternalUrl(base)) {
            throw new Error(`chrome-resolver: no mapping for ${url} in ${fileId}`);
          }
          return null;
        }
        // SVGs are inlined as data URIs so the CSS is self-contained for library distribution
        if (resolved.endsWith('.svg')) {
          const source = fs.readFileSync(resolved, 'utf8');
          return `data:image/svg+xml,${encodeURIComponent(source)}${suffix}`;
        }
        return './' + path.relative(path.dirname(fileId), resolved).replace(/\\/g, '/') + suffix;
      });

      if (replaced !== decl.value) decl.value = replaced;
    },
  };
}

/**
 * Rewrites url() tokens in a CSS value string.
 * Handles url(path), url("path"), url('path').
 * @param {string} value
 * @param {(url: string) => string | null} replacer
 * @returns {string}
 */
function rewriteUrls(value, replacer) {
  let result = '';
  let i = 0;

  while (i < value.length) {
    const urlIdx = value.indexOf('url(', i);
    if (urlIdx === -1) { result += value.slice(i); break; }

    result += value.slice(i, urlIdx + 4); // up to and including 'url('
    i = urlIdx + 4;

    // skip whitespace
    while (i < value.length && value[i] === ' ') { result += value[i++]; }

    const quote = value[i] === '"' || value[i] === "'" ? value[i] : null;
    if (quote) i++;

    const urlEnd = quote ? value.indexOf(quote, i) : value.indexOf(')', i);
    if (urlEnd === -1) { result += value.slice(i); break; }

    const url = value.slice(i, urlEnd);
    const rewritten = replacer(url);

    if (rewritten) {
      if (quote) result += quote + rewritten + quote;
      else result += rewritten;
    } else {
      if (quote) result += quote + url + quote;
      else result += url;
    }
    i = urlEnd + (quote ? 1 : 0); // skip closing quote; ')' is still ahead
  }

  return result;
}
