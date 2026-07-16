// @ts-check
// PostCSS plugin that evaluates @media -moz-pref("prefname") { ... } blocks.
// Enabled prefs have their block contents kept (wrapper removed); disabled/absent prefs
// have the entire block removed. Mirrors how Firefox evaluates these at runtime.

/**
 * @param {Record<string, boolean>} mozPrefs
 * @returns {import('postcss').Plugin}
 */
export function createMozPrefPlugin(mozPrefs) {
  return {
    postcssPlugin: "moz-pref-strip",
    AtRule: {
      media(atRule) {
        const match = atRule.params.match(/-moz-pref\("([^"]+)"\)/);
        if (!match) {
          return;
        }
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
