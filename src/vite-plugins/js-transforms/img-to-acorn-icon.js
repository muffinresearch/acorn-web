// @ts-check
// Renames <img> to <acorn-icon> in html`` templates, updates img CSS selectors in css``
// templates, and injects a virtual:acorn-icon import.
// Port of src/transform/js.rs transform_img_to_acorn_icon.

import recast from "recast";
import { parseFragment } from "parse5";
import postcss from "postcss";
import { parser } from "./parser.js";
import { walkParse5 } from "../utils.js";

// recast's traversal API expects ast-types nodes; b constructs new nodes in that shape.
const { builders: b } = recast.types;

export const ACORN_ICON_VIRTUAL = "virtual:acorn-icon";

/**
 * @param {string} code
 * @returns {string}
 */
export function transformImgToAcornIcon(code) {
  if (!code.includes("<img")) {
    return code;
  }

  const ast = recast.parse(code, { parser });
  let imgFound = false;

  // Pass 1: rename <img> → <acorn-icon> in html`` templates.
  // Operates on the full quasis array so tags split across expression boundaries are handled.
  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== "Identifier" || tag.name !== "html") {
        return this.traverse(path);
      }
      if (renameImgInTemplate(quasi.quasis, quasi.expressions)) {
        imgFound = true;
      }
      return this.traverse(path);
    },
  });

  if (!imgFound) {
    return code;
  }

  // Pass 2: add acorn-icon alongside img in css`` selectors
  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== "Identifier" || tag.name !== "css") {
        return this.traverse(path);
      }

      for (const elem of quasi.quasis) {
        if (!elem.value.raw.includes("img")) {
          continue;
        }
        const updated = updateCssImgSelectors(elem.value.raw);
        if (updated !== elem.value.raw) {
          elem.value.raw = updated;
          elem.value.cooked = updated;
        }
      }
      return this.traverse(path);
    },
  });

  // Pass 3: inject import after last import declaration
  let lastImportPath = null;
  recast.visit(ast, {
    visitImportDeclaration(path) {
      lastImportPath = path;
      return this.traverse(path);
    },
  });

  const importNode = b.importDeclaration(
    [],
    b.stringLiteral(ACORN_ICON_VIRTUAL)
  );
  if (lastImportPath) {
    lastImportPath.insertAfter(importNode);
  } else {
    ast.program.body.unshift(importNode);
  }

  return recast.print(ast).code;
}

/**
 * acorn-icon renders its `src` as a solid-`currentColor` CSS mask shape — a faithful
 * stand-in for Firefox's `-moz-context-properties` on small monochrome icons, but wrong
 * for full-color decorative images.
 *
 * When `src` is bound to an expression, Firefox source consistently names icon-purpose
 * props `iconSrc` (moz-button, moz-badge, moz-page-header, etc.) and decorative-photo props
 * `imageSrc` (moz-promo, moz-visual-picker) — use that naming convention.
 *
 * When `src` is a literal chrome:// path, Firefox stores recolorable icons under an
 * `/icons/` directory (e.g. chrome://global/skin/icons/*.svg) and decorative art elsewhere
 * (e.g. chrome://global/skin/illustrations/security-error.svg,
 * chrome://browser/content/profiles/assets/system-theme-background.svg) — use that instead.
 * @param {string} attrs
 * @param {Array} expressions
 * @returns {boolean}
 */
function isDecorativeImage(attrs, expressions) {
  const match = attrs.match(
    new RegExp(`src=["']?${SENTINEL_PREFIX}(\\d+)${SENTINEL_SUFFIX}`)
  );
  if (!match) {
    const literal = attrs.match(/src=["']([^"']+)["']/);
    return !!literal && !/\/icons\//.test(literal[1]);
  }
  const expr = expressions[Number(match[1])];
  const source = recast.print(expr).code;
  return /image/i.test(source) && !/icon/i.test(source);
}

const SENTINEL_PREFIX = "__ACORN_EXPR_";
const SENTINEL_SUFFIX = "__";

/** @param {number} i @returns {string} */
function makeSentinel(i) {
  return `${SENTINEL_PREFIX}${i}${SENTINEL_SUFFIX}`;
}

/**
 * Joins all quasis with sentinel placeholders so parse5 sees complete HTML,
 * renames every icon-purpose <img> → <acorn-icon>, then splits back to update
 * each quasi. Handles img tags whose attributes span template expression
 * boundaries. Returns true if any changes were made.
 * @param {Array} quasis
 * @param {Array} expressions - the html`` template's interpolated expressions,
 *   aligned 1:1 with the sentinels inserted between quasis
 * @returns {boolean}
 */
function renameImgInTemplate(quasis, expressions) {
  if (!quasis.some((q) => q.value.raw.includes("<img"))) {
    return false;
  }

  const sentinels = quasis.slice(0, -1).map((_, i) => makeSentinel(i));
  let joined = "";
  for (let i = 0; i < quasis.length; i++) {
    joined += quasis[i].value.raw;
    if (i < sentinels.length) {
      joined += sentinels[i];
    }
  }

  const frag = parseFragment(joined, { sourceCodeLocationInfo: true });
  const replacements = [];

  for (const node of walkParse5(frag)) {
    if (node.nodeName !== "img") {
      continue;
    }
    const loc = node.sourceCodeLocation;
    if (!loc) {
      continue;
    }

    const original = joined.slice(loc.startOffset, loc.endOffset);
    const inner = original.slice(4).trimEnd(); // strip `<img`
    const selfClose = inner.endsWith("/>");
    const attrs = selfClose
      ? inner.slice(0, -2).trimEnd()
      : inner.slice(0, -1).trimEnd();

    if (isDecorativeImage(attrs, expressions)) {
      continue;
    }

    replacements.push({
      start: loc.startOffset,
      end: loc.endOffset,
      replacement: `<acorn-icon${attrs}></acorn-icon>`,
    });
  }

  if (replacements.length === 0) {
    return false;
  }

  // Apply replacements in reverse order to preserve offsets
  let result = joined;
  for (const { start, end, replacement } of [...replacements].reverse()) {
    result = result.slice(0, start) + replacement + result.slice(end);
  }

  // Strip stray </img> end tags — img is void in HTML5 so parse5 excludes them
  // from the element location; after replacing the start tag they become orphaned.
  result = result.replace(/<\/img\s*>/g, "");

  // Split back by sentinels and update quasis
  const parts = splitBySentinels(result, sentinels);
  let changed = false;
  for (let i = 0; i < quasis.length; i++) {
    if (parts[i] !== quasis[i].value.raw) {
      quasis[i].value.raw = parts[i];
      quasis[i].value.cooked = parts[i];
      changed = true;
    }
  }
  return changed;
}

/**
 * Splits str by each sentinel in order, returning the parts between them.
 * @param {string} str
 * @param {string[]} sentinels
 * @returns {string[]}
 */
function splitBySentinels(str, sentinels) {
  const parts = [];
  let remaining = str;
  for (const sentinel of sentinels) {
    const idx = remaining.indexOf(sentinel);
    if (idx === -1) {
      parts.push(remaining);
      remaining = "";
      break;
    }
    parts.push(remaining.slice(0, idx));
    remaining = remaining.slice(idx + sentinel.length);
  }
  parts.push(remaining);
  return parts;
}

/**
 * Processes CSS with PostCSS to add `acorn-icon` alongside `img` in rule selectors.
 * @param {string} css
 * @returns {string}
 */
function updateCssImgSelectors(css) {
  const root = postcss.parse(css);
  let changed = false;

  root.walkRules((rule) => {
    if (rule.selector.includes(":has(img)")) {
      rule.selector = rule.selector
        .split(":has(img)")
        .join(":has(img, acorn-icon)");
      changed = true;
    }

    // Word-boundary check on the PostCSS-parsed selector string (isolated from property values).
    const extra = rule.selectors
      .filter((s) => /\bimg\b/.test(s) && !s.includes(":has(img)"))
      .map((s) => s.replace(/\bimg\b/g, "acorn-icon"));
    if (extra.length) {
      rule.selectors = [...rule.selectors, ...extra];
      changed = true;
    }
  });

  return changed ? root.toString() : css;
}
