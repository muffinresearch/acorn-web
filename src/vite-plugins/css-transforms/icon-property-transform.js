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

/**
 * Identifies a rule by each of its individual (comma-split) selectors plus its
 * chain of enclosing rules/at-rules, so sibling rules that repeat a selector
 * under the same parent (a common Firefox authoring pattern — layout properties,
 * icon properties, and state variants each get their own block) are grouped
 * together, while same-named selectors in unrelated parts of the stylesheet are
 * not. A rule with a comma-separated selector list (e.g. `.chevron-icon,
 * #heading-icon`) yields one key per individual selector, so it's grouped with
 * sibling rules for *either* name.
 * @param {import('postcss').Rule} rule
 * @returns {string[]}
 */
function selectorKeys(rule) {
  /** @type {string[]} */
  const ancestry = [];
  /** @type {import('postcss').AnyNode | undefined} */
  let node = rule.parent;
  while (node && node.type !== "root") {
    if (node.type === "rule") {
      ancestry.unshift(/** @type {import('postcss').Rule} */ (node).selector);
    } else if (node.type === "atrule") {
      const atRule = /** @type {import('postcss').AtRule} */ (node);
      ancestry.unshift(`@${atRule.name} ${atRule.params}`);
    }
    node = node.parent;
  }
  const scope = ancestry.join(" > ");
  return rule.selectors.map((selector) => `${scope} > ${selector}`);
}

/** @type {import('postcss').PluginCreator<void>} */
const iconPropertyPlugin = () => {
  /**
   * Maps a selector's group key (see selectorKey) to whether ANY sibling rule
   * sharing that selector under the same parent has an SVG background-image,
   * content SVG, or color declaration — since those sibling rules determine how
   * a `fill` declaration in *this* rule should convert, even when they live in
   * separate rule blocks.
   * @type {Map<string, { hasBgSvg: boolean, hasContentSvg: boolean, hasColor: boolean }>}
   */
  let selectorInfo;

  return {
    postcssPlugin: "firefox-icon-property-transform",

    Once(root) {
      selectorInfo = new Map();
      root.walkRules((rule) => {
        const decls = collectDecls(rule);
        const hasBgSvg = (decls.get("background-image") ?? []).some((d) =>
          hasSvgUrl(d.value)
        );
        const hasContentSvg = (decls.get("content") ?? []).some(
          (d) => d.value.startsWith("url(") && hasSvgUrl(d.value)
        );
        const hasColor = decls.has("color");

        for (const key of selectorKeys(rule)) {
          const info = selectorInfo.get(key) ?? {
            hasBgSvg: false,
            hasContentSvg: false,
            hasColor: false,
          };
          info.hasBgSvg ||= hasBgSvg;
          info.hasContentSvg ||= hasContentSvg;
          info.hasColor ||= hasColor;
          selectorInfo.set(key, info);
        }
      });
    },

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

      let hasBgSvg = bgImages.length > 0;
      let hasContentSvg = contentSvgs.length > 0;
      let hasColor = decls.has("color");
      for (const key of selectorKeys(rule)) {
        const info = selectorInfo.get(key);
        if (!info) {
          continue;
        }
        hasBgSvg ||= info.hasBgSvg;
        hasContentSvg ||= info.hasContentSvg;
        hasColor ||= info.hasColor;
      }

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
  };
};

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
