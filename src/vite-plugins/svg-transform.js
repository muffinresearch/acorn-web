// @ts-check
// Vite plugin: rewrites Firefox-specific SVG fill attributes for cross-browser compatibility.
// Port of src/pipeline/svg.rs.
//
// Firefox uses fill="context-fill" and fill-opacity="context-fill-opacity" to allow CSS to
// control SVG icon colors via -moz-context-properties. Outside Firefox these values are
// invalid and make icons invisible. Simple attribute substitution — no XML parser needed.
//
// Also strips @media -moz-pref("pref.name") { ... } blocks from SVG <style> sections.
// Firefox uses these to conditionally activate alternate visual styles based on preferences.
// Outside Firefox the blocks are unknown/ignored; we evaluate them at build time using
// the [moz_prefs] table in config.toml (defaulting unknown prefs to false/disabled).

/**
 * Rewrites Firefox context-fill SVG attributes to cross-browser equivalents.
 * @param {string} source
 * @returns {string}
 */
export function applySvgContextFill(source) {
  return source
    .replace(/fill="context-fill[^"]*"/g, 'fill="black"')
    .replace(/\s*fill-opacity="context-fill-opacity"/g, "");
}

/**
 * Strips or evaluates @media -moz-pref() blocks from CSS/SVG content.
 * When a preference is enabled (true in prefs map), the block's inner rules are kept
 * and the @media wrapper removed. When disabled or absent, the whole block is removed.
 * @param {string} content
 * @param {Record<string, boolean>} prefs
 * @returns {string}
 */
export function stripMozPref(content, prefs) {
  if (!content.includes("-moz-pref")) {
    return content;
  }

  const re = /@media\s+-moz-pref\("([^"]+)"\)\s*\{/g;
  /** @type {Array<{start: number, end: number, replacement: string}>} */
  const replacements = [];
  let match;

  while ((match = re.exec(content)) !== null) {
    const prefName = match[1];
    const blockStart = match.index;
    const contentStart = blockStart + match[0].length;

    let depth = 1;
    let i = contentStart;
    while (i < content.length && depth > 0) {
      if (content[i] === "{") {
        depth++;
      } else if (content[i] === "}") {
        depth--;
      }
      i++;
    }

    const blockContent = content.slice(contentStart, i - 1);
    const enabled = prefs[prefName] ?? false;
    replacements.push({
      start: blockStart,
      end: i,
      replacement: enabled ? blockContent : "",
    });
  }

  // Apply in reverse so earlier indices stay valid after each splice
  for (let j = replacements.length - 1; j >= 0; j--) {
    const { start, end, replacement } = replacements[j];
    content = content.slice(0, start) + replacement + content.slice(end);
  }

  return content;
}

/**
 * Applies all SVG source transforms: context-fill rewrite + -moz-pref evaluation.
 * Use this wherever SVG content is read from the Firefox source tree.
 * @param {string} source
 * @param {Record<string, boolean>} [prefs]
 * @returns {string}
 */
export function transformSvgContent(source, prefs = {}) {
  return stripMozPref(applySvgContextFill(source), prefs);
}

/**
 * @param {{ mozPrefs?: Record<string, boolean> }} [opts]
 * @returns {import('vite').Plugin}
 */
export default function svgTransform({ mozPrefs = {} } = {}) {
  return {
    name: "firefox-svg-transform",

    transform(code, id) {
      if (!id.match(/\.svg(\?|$)/)) {
        return null;
      }
      if (!code.includes("context-fill") && !code.includes("-moz-pref")) {
        return null;
      }
      return { code: transformSvgContent(code, mozPrefs), map: null };
    },
  };
}
