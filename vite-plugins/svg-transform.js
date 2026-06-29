// @ts-check
// Vite plugin: rewrites Firefox-specific SVG fill attributes for cross-browser compatibility.
// Port of src/pipeline/svg.rs.
//
// Firefox uses fill="context-fill" and fill-opacity="context-fill-opacity" to allow CSS to
// control SVG icon colors via -moz-context-properties. Outside Firefox these values are
// invalid and make icons invisible. Simple attribute substitution — no XML parser needed.

/**
 * Rewrites Firefox context-fill SVG attributes to cross-browser equivalents.
 * Shared by the svgTransform plugin and icon-template-import.js.
 * @param {string} source
 * @returns {string}
 */
export function applySvgContextFill(source) {
  return source
    .replace(/fill="context-fill[^"]*"/g, 'fill="black"')
    .replace(/\s*fill-opacity="context-fill-opacity"/g, '');
}

/** @returns {import('vite').Plugin} */
export default function svgTransform() {
  return {
    name: 'firefox-svg-transform',

    transform(code, id) {
      if (!id.match(/\.svg(\?|$)/)) return null;
      if (!code.includes('context-fill')) return null;
      return { code: applySvgContextFill(code), map: null };
    },
  };
}
