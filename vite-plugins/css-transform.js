// @ts-check
// Vite plugin: transforms CSS files from Firefox source.
// - Inlines @import url(chrome://...) rules (Vite's CSS @import resolver bypasses resolveId)
// - chrome:// URL rewriting in url() property values
// - Icon property transform (-moz-context-properties → mask-image)

import postcss from 'postcss';
import iconPropertyPlugin from './css-transforms/icon-property-transform.js';
import { createChromeUrlRewriter } from './css-transforms/chrome-url-rewriter.js';
import { inlineChromeAtImports } from './css-transforms/chrome-import-inliner.js';

/**
 * @param {{ firefoxRoot: string, chromeMapPath: string }} options
 * @returns {import('vite').Plugin}
 */
export default function cssTransform({ firefoxRoot, chromeMapPath }) {
  /** @type {import('./chrome-map-parser.js').ChromeMapResolver | null} */
  let resolver = null;
  /** @type {import('postcss').Processor | null} */
  let processor = null;

  return {
    name: 'firefox-css-transform',
    enforce: 'pre',

    async buildStart() {
      const { createChromeMapResolver } = await import('./chrome-map-parser.js');
      resolver = createChromeMapResolver(firefoxRoot, chromeMapPath);
      processor = postcss([iconPropertyPlugin, createChromeUrlRewriter(resolver)]);
    },

    async transform(code, id) {
      if (!id.match(/\.css(\?|$)/)) return null;
      if (!resolver || !processor) return null;

      // Step 1: inline chrome:// @imports (Vite won't resolve these via resolveId)
      let css = code;
      if (css.includes('chrome://') || css.includes('resource://')) {
        const { code: inlined, watchFiles } = inlineChromeAtImports(css, id, resolver);
        css = inlined;
        for (const f of watchFiles) this.addWatchFile(f);
      }

      // Step 2: icon property transform + url() rewriting via PostCSS
      if (
        !css.includes('-moz-context-properties') &&
        !css.includes('.svg') &&
        !css.includes('chrome://') &&
        !css.includes('resource://')
      ) {
        return css === code ? null : { code: css, map: null };
      }

      const result = await processor.process(css, { from: id, map: { inline: false } });

      return {
        code: result.css,
        map: result.map?.toString() ?? null,
      };
    },
  };
}
