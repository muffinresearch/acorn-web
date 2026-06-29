// @ts-check
// PostCSS plugin: rewrites url(chrome://...) in CSS property values.
// CSS @import chrome:// URLs are handled separately by chrome-import-inliner.js.
//
// Two modes depending on whether emitFile + firefoxRoot are provided:
//   - Standalone CSS (emitFile given): emits the SVG as a dist asset at assets/icons/{name},
//     rewrites url() to a relative path from the CSS file's OUTPUT location.
//   - CSS-in-JS (no emitFile): inlines SVG as a base64 data URI so it works inside
//     Shadow DOM adoptedStyleSheets (relative paths resolve relative to the page, not component).

import fs from 'node:fs';
import path from 'node:path';
import { transformSvgContent } from '../svg-transform.js';

/**
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {{ firefoxRoot?: string, emitFile?: (opts: { type: string, fileName: string, source: string }) => void, mozPrefs?: Record<string, boolean> }} [opts]
 * @returns {import('postcss').Plugin}
 */
export function createChromeUrlRewriter(resolver, opts = {}) {
  const { firefoxRoot, emitFile, mozPrefs = {} } = opts;
  const emitMode = !!(firefoxRoot && emitFile);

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

        const isSvg = resolved.toLowerCase().endsWith('.svg');

        if (isSvg && emitMode) {
          // Standalone CSS: emit the SVG as a dist asset and compute a relative path
          // from the current CSS file's OUTPUT location to assets/icons/{basename}.
          const svgContent = transformSvgContent(fs.readFileSync(resolved, 'utf8'), mozPrefs);
          const basename = path.basename(resolved);
          const fileName = `assets/icons/${basename}`;
          emitFile?.({ type: 'asset', fileName, source: svgContent });

          // The CSS file at {firefoxRoot}/a/b/c.css goes to dist at assets/a/b/c.css.
          // path.relative between two source-tree paths equals path.relative between
          // their dist counterparts when both are under the same firefoxRoot prefix
          // (the prefix cancels). So we compute the relative path between source dirs
          // — but icons are emitted flat to assets/icons/, not mirroring the source.
          // We need the depth from assets/ root to the CSS output dir to get the right ../../../.
          const cssRelFromFirefox = path.relative(firefoxRoot, fileId);
          const cssOutputDir = `assets/${path.dirname(cssRelFromFirefox)}`;
          const relToSvg = './' + path.relative(cssOutputDir, fileName).replace(/\\/g, '/');
          return relToSvg + suffix;
        }

        if (isSvg && !emitMode) {
          // CSS-in-JS: inline as base64 data URI (relative paths break inside Shadow DOM)
          const svgContent = transformSvgContent(fs.readFileSync(resolved, 'utf8'), mozPrefs);
          const b64 = Buffer.from(svgContent).toString('base64');
          return `data:image/svg+xml;base64,${b64}${suffix}`;
        }

        // Non-SVG chrome:// url() — use source-relative path as best effort.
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

    // For unquoted urls, trim trailing whitespace (e.g. url( foo.svg )) before the
    // resolver lookup. Preserve rawUrl so we can emit it unchanged if not replaced.
    const rawUrl = value.slice(i, urlEnd);
    const url = quote ? rawUrl : rawUrl.trimEnd();
    const rewritten = replacer(url);

    if (rewritten !== null) {
      if (quote) result += quote + rewritten + quote;
      else result += rewritten;
    } else {
      if (quote) result += quote + rawUrl + quote;
      else result += rawUrl;
    }
    i = urlEnd + (quote ? 1 : 0); // skip closing quote; ')' is still ahead
  }

  return result;
}
