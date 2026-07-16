// @ts-check
// Rewrites chrome:// asset URLs in src=/iconsrc= attributes inside html`` templates.
// Emits the SVG as a dist asset and uses import.meta.ROLLUP_FILE_URL_<id> so Rollup
// writes a correct relative URL to the copied file — no data-URL inlining.

import fs from "node:fs";
import path from "node:path";
import recast from "recast";
import { parseFragment } from "parse5";
import { parser } from "./parser.js";
import { transformSvgContent } from "../svg-transform.js";
import { walkParse5 } from "../utils.js";

// recast's traversal API expects ast-types nodes; b constructs new nodes in that shape.
const { builders: b } = recast.types;

const ASSET_ATTRS = new Set(["src", "iconsrc"]);

/**
 * @param {string} code
 * @param {string} id - absolute path of the JS file being transformed
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {(opts: { type: 'asset', fileName: string, source: string }) => string} emitFile
 * @returns {string}
 */
export function transformIconTemplateImports(
  code,
  id,
  resolver,
  emitFile,
  mozPrefs = {}
) {
  if (!code.includes("chrome://")) {
    return code;
  }

  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitTaggedTemplateExpression(nodePath) {
      const { tag, quasi } = nodePath.node;
      if (tag.type !== "Identifier" || tag.name !== "html") {
        return this.traverse(nodePath);
      }

      let quasiIndex = 0;
      while (quasiIndex < quasi.quasis.length) {
        const elem = quasi.quasis[quasiIndex];
        const raw = elem.value.raw;

        if (!raw.includes("chrome://")) {
          quasiIndex++;
          continue;
        }

        const replacement = findFirstChromeAssetAttr(raw, id, resolver);
        if (!replacement) {
          quasiIndex++;
          continue;
        }

        const { before, after, absPath } = replacement;
        const isTail = elem.tail;

        elem.value.raw = before;
        elem.value.cooked = before;
        elem.tail = false;

        quasi.quasis.splice(
          quasiIndex + 1,
          0,
          b.templateElement({ raw: after, cooked: after }, isTail)
        );
        quasi.expressions.splice(
          quasiIndex,
          0,
          buildAssetExpression(absPath, emitFile, mozPrefs)
        );

        changed = true;
        quasiIndex += 2;
      }

      return this.traverse(nodePath);
    },
  });

  return changed ? recast.print(ast).code : code;
}

// Template quasis frequently end mid-element (e.g. `@click=`), making them
// unparseable as standalone fragments. Wrapping in a div lets parse5 handle
// partial elements; we subtract the wrapper length to recover original offsets.
const WRAP = "<div>";
const WRAP_LEN = WRAP.length;

/**
 * @param {string} raw
 * @param {string} fileId - absolute path of the JS file being transformed
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @returns {{ before: string, after: string, absPath: string } | null}
 */
function findFirstChromeAssetAttr(raw, fileId, resolver) {
  const frag = parseFragment(WRAP + raw + "</div>", {
    sourceCodeLocationInfo: true,
  });

  for (const node of walkParse5(frag)) {
    // @ts-expect-error not every parse5 node has .attrs (only Element/Template do) —
    // the falsy check below already handles that at runtime.
    if (!node.attrs) {
      continue;
    }
    // @ts-expect-error see note above
    for (const attr of node.attrs) {
      if (!ASSET_ATTRS.has(attr.name) || !resolver.isInternalUrl(attr.value)) {
        continue;
      }

      const absPath = resolver.resolveUrl(attr.value);
      if (!absPath) {
        continue;
      }

      // @ts-expect-error sourceCodeLocation's .attrs is only present for element locations
      const loc = node.sourceCodeLocation?.attrs?.[attr.name];
      if (!loc) {
        continue;
      }

      // Subtract wrapper offset; loc spans full `name="value"` token
      const valueStart = loc.startOffset - WRAP_LEN + attr.name.length + 2;
      const valueEnd = loc.endOffset - WRAP_LEN - 1;

      return {
        before: raw.slice(0, valueStart),
        after: raw.slice(valueEnd),
        absPath,
      };
    }
  }

  return null;
}

/**
 * Emits the SVG as a dist asset and builds: import.meta.ROLLUP_FILE_URL_<referenceId>
 * Rollup replaces that with new URL('../../assets/icons/foo.svg', import.meta.url) at bundle time.
 * @param {string} absPath - absolute path to the SVG in the Firefox source tree
 * @param {(opts: { type: 'asset', fileName: string, source: string }) => string} emitFile
 */
function buildAssetExpression(absPath, emitFile, mozPrefs = {}) {
  const source = fs.readFileSync(absPath, "utf8");
  const transformed = transformSvgContent(source, mozPrefs);

  const referenceId = emitFile({
    type: "asset",
    fileName: `assets/icons/${path.basename(absPath)}`,
    source: transformed,
  });

  // import.meta.ROLLUP_FILE_URL_<referenceId>
  return b.memberExpression(
    b.metaProperty(b.identifier("import"), b.identifier("meta")),
    b.identifier("ROLLUP_FILE_URL_" + referenceId)
  );
}
