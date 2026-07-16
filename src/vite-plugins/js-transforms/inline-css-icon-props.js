// @ts-check
// Applies the icon property transform to css`` tagged template literals.
// Port of src/transform/js_transform/css_inline_transform.rs (icon property portion).

import recast from "recast";
import { parser } from "./parser.js";
import { transformIconProperties } from "../css-transforms/icon-property-transform.js";

/**
 * @param {string} code
 * @returns {string}
 */
export function inlineCssIconProps(code) {
  if (!code.includes("-moz-context-properties")) {
    return code;
  }
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== "Identifier" || tag.name !== "css") {
        return this.traverse(path);
      }

      for (const elem of quasi.quasis) {
        const { raw } = elem.value;
        if (!raw.includes("-moz-context-properties")) {
          continue;
        }
        const transformed = transformIconProperties(raw).trim();
        elem.value.raw = transformed;
        elem.value.cooked = transformed;
        changed = true;
      }

      return this.traverse(path);
    },
  });

  return changed ? recast.print(ast).code : code;
}
