// @ts-check
// PostCSS plugin: rewrites url(chrome://...) in CSS property values.
// CSS @import chrome:// URLs are handled separately by chrome-import-inliner.js.
//
// Three modes depending on which options are provided:
//   - Standalone CSS (firefoxRoot + emitFile): emits the SVG as a dist asset, rewrites url() to
//     a relative path from the CSS file's OUTPUT location.
//   - CSS-in-JS (emitFile only, no firefoxRoot): emits the SVG as a dist asset and returns a
//     __ROLLUP_FILE_URL_<referenceId>__ placeholder. css-inline.js splits on these placeholders
//     and builds unsafeCSS(`...${import.meta.ROLLUP_FILE_URL_*}...`) — Rollup resolves those to
//     absolute URLs at bundle time, which work correctly inside Shadow DOM.
//   - No emitFile: falls back to base64 data URI.

import fs from "node:fs";
import path from "node:path";
import { noMappingMessage } from "../chrome-map-parser.js";
import { transformSvgContent } from "../svg-transform.js";

/**
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {{ firefoxRoot?: string, emitFile?: (opts: { type: string, fileName: string, source: string }) => void, mozPrefs?: Record<string, boolean> }} [opts]
 * @returns {import('postcss').Plugin}
 */
export function createChromeUrlRewriter(resolver, opts = {}) {
  const { firefoxRoot, emitFile, mozPrefs = {} } = opts;

  return {
    postcssPlugin: "chrome-url-rewriter",

    Declaration(decl, { result }) {
      if (
        !decl.value.includes("chrome://") &&
        !decl.value.includes("resource://")
      ) {
        return;
      }

      const fileId = result.opts.from;
      if (
        !fileId ||
        fileId.startsWith("chrome://") ||
        fileId.startsWith("resource://")
      ) {
        return;
      }

      const replaced = rewriteUrls(decl.value, (url) => {
        // Strip fragment/query before lookup, re-append after (e.g. rating-star.svg#empty)
        const sepIdx = url.search(/[?#]/);
        const base = sepIdx >= 0 ? url.slice(0, sepIdx) : url;
        const suffix = sepIdx >= 0 ? url.slice(sepIdx) : "";

        const resolved = resolver.resolveUrl(base);
        if (!resolved) {
          if (resolver.isInternalUrl(base)) {
            throw new Error(noMappingMessage(url, `in ${fileId}`));
          }
          return null;
        }

        const isSvg = resolved.toLowerCase().endsWith(".svg");

        if (isSvg && emitFile) {
          const svgContent = transformSvgContent(
            fs.readFileSync(resolved, "utf8"),
            mozPrefs
          );
          const basename = path.basename(resolved);
          const fileName = `assets/icons/${basename}`;
          const referenceId = emitFile({
            type: "asset",
            fileName,
            source: svgContent,
          });

          if (firefoxRoot) {
            // Standalone CSS: compute a relative path from the CSS file's OUTPUT location
            // to assets/icons/{basename}. The CSS file at {firefoxRoot}/a/b/c.css goes to
            // dist at assets/a/b/c.css; icons are emitted flat to assets/icons/.
            const cssRelFromFirefox = path.relative(firefoxRoot, fileId);
            const cssOutputDir = `assets/${path.dirname(cssRelFromFirefox)}`;
            const relToSvg =
              "./" + path.relative(cssOutputDir, fileName).replace(/\\/g, "/");
            return relToSvg + suffix;
          } else {
            // CSS-in-JS: return a placeholder that css-inline.js replaces with
            // import.meta.ROLLUP_FILE_URL_* inside an unsafeCSS() template literal.
            return `__ROLLUP_FILE_URL_${referenceId}__${suffix}`;
          }
        }

        if (isSvg && !emitFile) {
          // Fallback: no Rollup context available, inline as base64.
          const svgContent = transformSvgContent(
            fs.readFileSync(resolved, "utf8"),
            mozPrefs
          );
          const b64 = Buffer.from(svgContent).toString("base64");
          return `data:image/svg+xml;base64,${b64}${suffix}`;
        }

        // Non-SVG chrome:// url() — use source-relative path as best effort.
        return (
          "./" +
          path.relative(path.dirname(fileId), resolved).replace(/\\/g, "/") +
          suffix
        );
      });

      if (replaced !== decl.value) {
        decl.value = replaced;
      }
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
  let result = "";
  let i = 0;

  while (i < value.length) {
    const urlIdx = value.indexOf("url(", i);
    if (urlIdx === -1) {
      result += value.slice(i);
      break;
    }

    result += value.slice(i, urlIdx + 4); // up to and including 'url('
    i = urlIdx + 4;

    // skip whitespace
    while (i < value.length && value[i] === " ") {
      result += value[i++];
    }

    const quote = value[i] === '"' || value[i] === "'" ? value[i] : null;
    if (quote) {
      i++;
    }

    const urlEnd = quote ? value.indexOf(quote, i) : value.indexOf(")", i);
    if (urlEnd === -1) {
      result += value.slice(i);
      break;
    }

    // For unquoted urls, trim trailing whitespace (e.g. url( foo.svg )) before the
    // resolver lookup. Preserve rawUrl so we can emit it unchanged if not replaced.
    const rawUrl = value.slice(i, urlEnd);
    const url = quote ? rawUrl : rawUrl.trimEnd();
    const rewritten = replacer(url);

    if (rewritten !== null) {
      if (quote) {
        result += quote + rewritten + quote;
      } else {
        result += rewritten;
      }
    } else {
      if (quote) {
        result += quote + rawUrl + quote;
      } else {
        result += rawUrl;
      }
    }
    i = urlEnd + (quote ? 1 : 0); // skip closing quote; ')' is still ahead
  }

  return result;
}
