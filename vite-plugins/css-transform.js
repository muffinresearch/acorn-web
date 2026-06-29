// @ts-check
// Vite plugin: transforms CSS files from Firefox source.
//
// For standalone stylesheet files (passed as `stylesheets`):
//   - Processed in buildStart and emitted as assets at assets/{path-relative-to-firefoxRoot}
//   - @import url(chrome://...) → emits referenced CSS as assets, rewrites to relative paths
//   - url(chrome://...) for SVGs → emits SVG as assets/icons/{name}, rewrites to relative path
//   - Icon property transform (-moz-context-properties → mask-image)
//
// For imported CSS (transform hook, .css files imported from JS):
//   - Same transforms, but inlining is handled by css-inline.js upstream

import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import iconPropertyPlugin from './css-transforms/icon-property-transform.js';
import { createChromeUrlRewriter } from './css-transforms/chrome-url-rewriter.js';
import { emitAndRewriteChromeAtImports } from './css-transforms/chrome-import-inliner.js';

/**
 * PostCSS plugin that evaluates @media -moz-pref("prefname") { ... } blocks.
 * Enabled prefs have their block contents kept (wrapper removed); disabled/absent prefs
 * have the entire block removed. Mirrors how Firefox evaluates these at runtime.
 * @param {Record<string, boolean>} mozPrefs
 * @returns {import('postcss').Plugin}
 */
function createMozPrefPlugin(mozPrefs) {
  return {
    postcssPlugin: 'moz-pref-strip',
    AtRule: {
      media(atRule) {
        const match = atRule.params.match(/-moz-pref\("([^"]+)"\)/);
        if (!match) return;
        const enabled = mozPrefs[match[1]] ?? false;
        if (enabled) {
          atRule.replaceWith(...atRule.nodes);
        } else {
          atRule.remove();
        }
      },
    },
  };
}

/**
 * @param {{ firefoxRoot: string, chromeMapPath: string, stylesheets?: string[], mozPrefs?: Record<string, boolean> }} options
 * @returns {import('vite').Plugin}
 */
export default function cssTransform({ firefoxRoot, chromeMapPath, stylesheets = [], mozPrefs = {} }) {
  /** @type {import('./chrome-map-parser.js').ChromeMapResolver | null} */
  let resolver = null;

  // Deduplicate emitted assets across all CSS transforms in the build.
  const emittedAssets = new Map();

  /**
   * Wraps this.emitFile with deduplication — identical fileNames share a single emission.
   * @param {(opts: object) => string} rawEmitFile - bound this.emitFile
   * @returns {(opts: { type: string, fileName: string, source: string }) => string}
   */
  function makeEmitFile(rawEmitFile) {
    return (opts) => {
      const { fileName } = opts;
      if (emittedAssets.has(fileName)) return emittedAssets.get(fileName);
      const ref = rawEmitFile(opts);
      emittedAssets.set(fileName, ref);
      return ref;
    };
  }

  return {
    name: 'firefox-css-transform',
    enforce: 'pre',

    async buildStart() {
      const { createChromeMapResolver } = await import('./chrome-map-parser.js');
      resolver = createChromeMapResolver(firefoxRoot, chromeMapPath);
      emittedAssets.clear();

      if (stylesheets.length === 0) return;

      // Process and emit each standalone stylesheet directly as an asset.
      // We do this in buildStart rather than treating CSS files as Rollup input modules
      // because Vite's internal CSS entry handling emits them via its own asset pipeline,
      // which bypasses the transform hook — leaving chrome:// URLs unrewritten.
      const emitFile = makeEmitFile(this.emitFile.bind(this));

      for (const cssFile of stylesheets) {
        const content = fs.readFileSync(cssFile, 'utf8');

        // Create processor here so it captures this emitFile instance.
        const processor = postcss([
          createMozPrefPlugin(mozPrefs),
          iconPropertyPlugin,
          createChromeUrlRewriter(resolver, { firefoxRoot, emitFile, mozPrefs }),
        ]);

        // Rewrite chrome:// @imports (emitting referenced files recursively).
        let css = content;
        if (css.includes('chrome://') || css.includes('resource://')) {
          css = emitAndRewriteChromeAtImports(css, cssFile, firefoxRoot, resolver, emitFile, processor);
        }

        // Apply icon property + SVG url() transforms.
        const result = processor.process(css, { from: cssFile });

        const rel = path.relative(firefoxRoot, cssFile);
        emitFile({ type: 'asset', fileName: `assets/${rel}`, source: result.css });
      }
    },

    transform(code, id) {
      if (!id.match(/\.css(\?|$)/)) return null;
      if (!resolver) return null;

      // Build a per-transform emitFile wrapper that deduplicates by fileName.
      const emitFile = makeEmitFile(this.emitFile.bind(this));

      // The processor is created per-transform so it can capture the current emitFile.
      const processor = postcss([
        iconPropertyPlugin,
        createChromeUrlRewriter(resolver, { firefoxRoot, emitFile, mozPrefs }),
      ]);

      // Step 1: emit referenced chrome:// CSS files as dist assets and rewrite @imports.
      let css = code;
      if (css.includes('chrome://') || css.includes('resource://')) {
        css = emitAndRewriteChromeAtImports(css, id, firefoxRoot, resolver, emitFile, processor);
      }

      // Step 2: icon property transform + SVG url() rewriting via PostCSS.
      const needsPostcss =
        css.includes('-moz-context-properties') ||
        css.includes('.svg') ||
        css.includes('chrome://') ||
        css.includes('resource://');

      if (!needsPostcss) {
        return css === code ? null : { code: css, map: null };
      }

      const result = processor.process(css, { from: id, map: { inline: false } });

      return {
        code: result.css,
        map: result.map?.toString() ?? null,
      };
    },
  };
}
