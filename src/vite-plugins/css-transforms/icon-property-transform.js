// @ts-check
// PostCSS plugin: converts Firefox's -moz-context-properties icon coloring to mask-image CSS.
// Port of src/transform/css_transform/icon_property_transform.rs.
//
// PostCSS preserves unknown properties like -moz-context-properties in its AST (unlike
// lightningcss which drops them), making it the right tool for coordinating transforms
// across multiple declarations within the same rule.

import postcss from "postcss";

/** @param {string} value */
const hasSvgUrl = (value) => value.includes(".svg");

/**
 * @param {import('postcss').Rule} rule
 * @returns {Map<string, import('postcss').Declaration[]>}
 */
function collectDecls(rule) {
  /** @type {Map<string, import('postcss').Declaration[]>} */
  const map = new Map();
  rule.each((node) => {
    if (node.type === "decl") {
      const existing = map.get(node.prop) ?? [];
      existing.push(node);
      map.set(node.prop, existing);
    }
  });
  return map;
}

/** @type {import('postcss').PluginCreator<void>} */
const iconPropertyPlugin = () => ({
  postcssPlugin: "firefox-icon-property-transform",

  Rule(rule) {
    const decls = collectDecls(rule);

    const mozContext = decls.get("-moz-context-properties");
    const bgImages = (decls.get("background-image") ?? []).filter((d) =>
      hasSvgUrl(d.value)
    );
    const contentSvgs = (decls.get("content") ?? []).filter(
      (d) => d.value.startsWith("url(") && hasSvgUrl(d.value)
    );

    if (!mozContext && bgImages.length === 0 && contentSvgs.length === 0) {
      return;
    }

    const hasBgSvg = bgImages.length > 0;
    const hasContentSvg = contentSvgs.length > 0;
    const hasColor = decls.has("color");

    // A. background-image: url(*.svg) → mask-image (with -webkit- prefix)
    for (const decl of bgImages) {
      decl.cloneBefore({ prop: "-webkit-mask-image" });
      decl.prop = "mask-image";

      // background-size/repeat/position → mask-size/repeat/position
      for (const prop of [
        "background-size",
        "background-repeat",
        "background-position",
      ]) {
        for (const bgDecl of decls.get(prop) ?? []) {
          const maskProp = prop.replace("background-", "mask-");
          bgDecl.cloneBefore({ prop: `-webkit-${maskProp}` });
          bgDecl.prop = maskProp;
        }
      }
    }

    // B. content: url(*.svg) → content: ""; + mask-image approach
    for (const decl of contentSvgs) {
      // Extract the url() value
      const urlMatch = decl.value.match(/url\(([^)]+)\)/);
      const urlValue = urlMatch ? urlMatch[1] : decl.value;

      // cloneAfter inserts each node immediately after decl, so the last call ends up
      // closest to decl in the output. Call in reverse of desired output order so the
      // final CSS reads: -webkit-mask-image, mask-image, background-color, -webkit-mask-size, mask-size.
      decl.cloneAfter({ prop: "mask-size", value: "contain" });
      decl.cloneAfter({ prop: "-webkit-mask-size", value: "contain" });
      decl.cloneAfter({ prop: "background-color", value: "currentColor" });
      decl.cloneAfter({ prop: "mask-image", value: `url(${urlValue})` });
      decl.cloneAfter({
        prop: "-webkit-mask-image",
        value: `url(${urlValue})`,
      });
      decl.value = '""';
    }

    // C. Handle fill/stroke based on context
    if (mozContext) {
      for (const fillDecl of decls.get("fill") ?? []) {
        if (hasBgSvg || hasContentSvg) {
          fillDecl.prop = "background-color";
        } else if (hasColor) {
          fillDecl.remove();
        } else {
          fillDecl.prop = "color";
        }
      }

      for (const decl of decls.get("stroke") ?? []) {
        decl.remove();
      }
      for (const decl of decls.get("fill-opacity") ?? []) {
        decl.remove();
      }
      for (const decl of mozContext) {
        decl.remove();
      }
    }
  },
});

iconPropertyPlugin.postcss = true;

/**
 * Transform a CSS string, applying the icon property transform.
 * @param {string} css
 * @returns {string}
 */
export function transformIconProperties(css) {
  return postcss([iconPropertyPlugin]).process(css, { from: undefined }).css;
}

export default iconPropertyPlugin;
