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
 * Rewrites Firefox context-fill/context-stroke SVG attributes to cross-browser equivalents.
 * @param {string} source
 * @returns {string}
 */
export function applySvgContextFill(source) {
  return applySvgContextStroke(
    source
      .replace(/fill="context-fill[^"]*"/g, 'fill="black"')
      .replace(/\s*fill-opacity="context-fill-opacity"/g, "")
  );
}

/**
 * context-stroke icons (e.g. moz-checkbox's checkmark) are rendered as plain background
 * images rather than masked, so — unlike context-fill's "black" placeholder, which is just
 * a mask shape recolored downstream via CSS background-color — a context-stroke icon's
 * baked-in color IS its final visible color. Firefox's own CSS uses
 * `stroke: light-dark(white, black)` for these (white checkmark on an accent-colored
 * background in light mode, dark in dark mode); a single static color would look wrong in
 * one of the two schemes. Tags every context-stroke element with a class and injects a
 * <style> block using `@media (prefers-color-scheme: dark)`, which is evaluated against the
 * real OS/browser preference even though the SVG is loaded as an external image resource.
 * @param {string} source
 * @returns {string}
 */
function applySvgContextStroke(source) {
  if (!source.includes("context-stroke")) {
    return source;
  }

  let changed = false;
  let result = source.replace(/<[a-zA-Z][^>]*>/g, (tag) => {
    if (!tag.includes('stroke="context-stroke')) {
      return tag;
    }
    changed = true;
    let updated = tag.replace(/stroke="context-stroke[^"]*"/, 'stroke="white"');
    updated = /class="[^"]*"/.test(updated)
      ? updated.replace(/class="([^"]*)"/, 'class="$1 acorn-icon-stroke"')
      : updated.replace(/^<([a-zA-Z]+)/, '<$1 class="acorn-icon-stroke"');
    return updated;
  });

  if (!changed) {
    return result;
  }

  result = result.replace(/\s*stroke-opacity="context-stroke-opacity"/g, "");

  return result.replace(
    /(<svg\b[^>]*>)/,
    "$1<style>.acorn-icon-stroke{stroke:#fff}" +
      "@media (prefers-color-scheme:dark){.acorn-icon-stroke{stroke:#000}}</style>"
  );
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
      if (
        !code.includes("context-fill") &&
        !code.includes("context-stroke") &&
        !code.includes("-moz-pref")
      ) {
        return null;
      }
      return { code: transformSvgContent(code, mozPrefs), map: null };
    },
  };
}
