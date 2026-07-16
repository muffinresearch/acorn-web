// @ts-check
// Inlines <link rel="stylesheet"> tags in html`` templates as static styles = [css`...`].
// Port of src/transform/js_transform/css_inline_transform.rs.
//
// Uses recast + @babel/parser to traverse the AST.
// Uses a regex to remove link tags cleanly (parse5 would close any half-open element
// at an expression boundary and corrupt the template quasi string).
// Builds the static styles ClassProperty node without string escaping.

import fs from "node:fs";
import path from "node:path";
import recast from "recast";
import postcss from "postcss";
import { parser } from "./parser.js";
import iconPropertyPlugin from "../css-transforms/icon-property-transform.js";
import { createChromeUrlRewriter } from "../css-transforms/chrome-url-rewriter.js";
import { createMozPrefPlugin } from "../css-transforms/moz-pref-plugin.js";
import { inlineChromeAtImports } from "../css-transforms/chrome-import-inliner.js";

// recast's traversal API expects ast-types nodes; b constructs new nodes in that shape.
const { builders: b } = recast.types;

/**
 * @param {string} code
 * @param {string} id - absolute path of the JS file being transformed
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {((opts: { type: string, fileName: string, source: string }) => string) | undefined} emitFile
 * @param {Record<string, boolean>} [mozPrefs]
 * @returns {string}
 */
export function inlineCss(code, id, resolver, emitFile, mozPrefs = {}) {
  if (!code.includes("<link") || !code.includes("stylesheet")) {
    return code;
  }

  const ast = recast.parse(code, { parser });
  let changed = false;

  // Build a position-indexed map of ClassBody → superClassName by walking the AST
  // top-down. This avoids relying on recast's parentPath chain, which can be unreliable
  // for deeply nested nodes.
  /** @type {Array<{ classBody: import('ast-types').namedTypes.ClassBody, superClassName: string | null }>} */
  const classEntries = [];
  (function collectClasses(node) {
    if (!node || typeof node !== "object") {
      return;
    }
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      const superName =
        node.superClass?.type === "Identifier" ? node.superClass.name : null;
      classEntries.push({ classBody: node.body, superClassName: superName });
    }
    for (const key of Object.keys(node)) {
      if (key === "type" || key === "loc" || key === "start" || key === "end") {
        continue;
      }
      const val = node[key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item === "object") {
            collectClasses(item);
          }
        }
      } else if (val && typeof val === "object" && val.type) {
        collectClasses(val);
      }
    }
  })(ast.program);

  /** @param {import('ast-types').namedTypes.TaggedTemplateExpression} templateNode */
  function findEnclosingClassBody(templateNode) {
    // @ts-expect-error start/end are character offsets @babel/parser adds to every node;
    // ast-types' public Node type only declares line/column positions via `.loc`.
    const pos = templateNode.start;
    // Find the innermost class whose body contains this position
    let best = null;
    let bestSize = Infinity;
    for (const entry of classEntries) {
      const cb = entry.classBody;
      // @ts-expect-error see note above
      const [start, end] = [cb.start, cb.end];
      const size = end - start;
      if (start <= pos && pos <= end && size < bestSize) {
        best = entry;
        bestSize = size;
      }
    }
    return best;
  }

  // Track CSS blocks per ClassBody node so we can add static styles once per class.
  /** @type {Map<import('ast-types').namedTypes.ClassBody, { cssBlocks: string[], superClassName: string | null }>} */
  const classCssMap = new Map();

  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== "Identifier" || tag.name !== "html") {
        return this.traverse(path);
      }

      const cssBlocksForTemplate = [];

      for (const elem of quasi.quasis) {
        const raw = elem.value.raw;
        if (!raw.includes("<link") || !raw.includes("stylesheet")) {
          continue;
        }

        // Match <link ... > tags (including multi-line). The quasi string may end
        // mid-way through a sibling element's opening tag at a Lit expression
        // boundary — using an HTML parser (parse5) here would close that partial
        // element and corrupt the rest of the template. A targeted regex is safe
        // because link tags are void elements with no nested content.
        const linkTagRe = /<link(?:\s[\s\S]*?)?>/gs;
        let newRaw = raw;
        let offset = 0;
        let elemChanged = false;

        for (const match of [...raw.matchAll(linkTagRe)]) {
          const tagStr = match[0];
          if (!tagStr.includes("stylesheet")) {
            continue;
          }

          const hrefMatch = tagStr.match(/href=["']([^"']+)["']/);
          if (hrefMatch) {
            const cssPath = resolveCssPath(hrefMatch[1], id, resolver);
            if (cssPath) {
              const rawCss = fs.readFileSync(cssPath, "utf8");
              cssBlocksForTemplate.push(
                transformCss(
                  rawCss,
                  cssPath,
                  resolver,
                  emitFile,
                  mozPrefs
                ).trim()
              );
            }
          }

          // Remove just this tag from the accumulated string (adjust for prior removals)
          const start = (match.index ?? 0) - offset;
          newRaw = newRaw.slice(0, start) + newRaw.slice(start + tagStr.length);
          offset += tagStr.length;
          elemChanged = true;
          changed = true;
        }

        if (elemChanged) {
          elem.value.raw = newRaw;
          elem.value.cooked = newRaw;
        }
      }

      if (cssBlocksForTemplate.length > 0) {
        // Find the enclosing class by position (more reliable than parentPath traversal).
        const enclosing = findEnclosingClassBody(path.node);
        if (enclosing) {
          const { classBody, superClassName } = enclosing;
          const entry = classCssMap.get(classBody) ?? {
            cssBlocks: [],
            superClassName,
          };
          entry.cssBlocks.push(...cssBlocksForTemplate);
          classCssMap.set(classBody, entry);
        }
      }

      return this.traverse(path);
    },
  });

  // Inject static styles into each class that had CSS inlined
  for (const [classBody, { cssBlocks, superClassName }] of classCssMap) {
    const alreadyHasStyles = classBody.body.some(
      (el) =>
        el.type === "ClassProperty" &&
        el.static &&
        el.key.type === "Identifier" &&
        el.key.name === "styles"
    );
    if (!alreadyHasStyles) {
      classBody.body.push(
        buildStylesProp(cssBlocks.join("\n\n"), superClassName)
      );
      changed = true;
    }
  }

  if (classCssMap.size > 0) {
    ensureLitImport(ast, "css");
    const needsUnsafeCss = [...classCssMap.values()].some(({ cssBlocks }) =>
      cssBlocks.some((block) => block.includes("__ROLLUP_FILE_URL_"))
    );
    if (needsUnsafeCss) {
      ensureLitImport(ast, "unsafeCSS");
    }
  }

  return changed ? recast.print(ast).code : code;
}

/**
 * Full CSS pipeline: rewrite @imports, icon property transform, chrome:// URL rewrite.
 * @param {string} css
 * @param {string} cssPath
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {((opts: { type: string, fileName: string, source: string }) => string) | undefined} emitFile
 * @param {Record<string, boolean>} [mozPrefs]
 * @returns {string}
 */
function transformCss(css, cssPath, resolver, emitFile, mozPrefs = {}) {
  const { code: inlined } = inlineChromeAtImports(css, cssPath, resolver);
  const processor = postcss([
    createMozPrefPlugin(mozPrefs),
    iconPropertyPlugin,
    createChromeUrlRewriter(resolver, { emitFile, mozPrefs }),
  ]);
  return processor.process(inlined, { from: cssPath }).css;
}

/**
 * @param {string} href
 * @param {string} fileId
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @returns {string | null}
 */
function resolveCssPath(href, fileId, resolver) {
  if (resolver.isInternalUrl(href)) {
    return resolver.resolveUrl(href);
  }
  const p = path.resolve(path.dirname(fileId), href);
  return fs.existsSync(p) ? p : null;
}

/**
 * Ensures a named export is imported from lit.all.mjs. Adds to an existing lit import
 * if found, otherwise inserts a new import declaration.
 * @param {import('ast-types').namedTypes.File} ast
 * @param {string} name
 */
function ensureLitImport(ast, name) {
  const body = ast.program.body;
  for (const node of body) {
    if (node.type !== "ImportDeclaration") {
      continue;
    }
    const src = node.source.value;
    if (typeof src !== "string") {
      continue;
    }
    if (!src.includes("lit.all") && !src.includes("lit-all")) {
      continue;
    }
    const already = node.specifiers.some(
      (s) => s.type === "ImportSpecifier" && s.imported?.name === name
    );
    if (!already) {
      node.specifiers.push(
        b.importSpecifier(b.identifier(name), b.identifier(name))
      );
    }
    return;
  }
  body.unshift(
    b.importDeclaration(
      [b.importSpecifier(b.identifier(name), b.identifier(name))],
      b.stringLiteral("lit.all.mjs")
    )
  );
}

/** Escapes characters special in JS template literal raw values. */
function escapeForTemplateLiteral(str) {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
}

/**
 * Builds: static styles = [...(SuperClass.styles ?? []), <cssExpr>]
 *
 * If cssContent contains __ROLLUP_FILE_URL_<id>__ placeholders (from SVG assets emitted
 * by chrome-url-rewriter in CSS-in-JS mode), generates:
 *   unsafeCSS(`...${import.meta.ROLLUP_FILE_URL_<id>}...`)
 * Rollup replaces those at bundle time with absolute URLs derived from import.meta.url,
 * which resolve correctly inside Shadow DOM regardless of hosting context.
 *
 * Otherwise generates the simpler css`...` form.
 *
 * @param {string} cssContent
 * @param {string | null} superClass
 */
function buildStylesProp(cssContent, superClass) {
  // Non-greedy — Rollup reference IDs aren't guaranteed to be \w-only (e.g. can
  // contain $), so matching up to the next `__` is more robust than \w+.
  const PLACEHOLDER_RE = /__ROLLUP_FILE_URL_(.+?)__/g;
  const parts = cssContent.split(PLACEHOLDER_RE);

  let cssExpr;
  if (parts.length === 1) {
    // No asset placeholders — plain css`` tagged template.
    const raw = escapeForTemplateLiteral(cssContent);
    cssExpr = b.taggedTemplateExpression(
      b.identifier("css"),
      b.templateLiteral([b.templateElement({ raw, cooked: raw }, true)], [])
    );
  } else {
    // Has asset placeholders — unsafeCSS(`...${import.meta.ROLLUP_FILE_URL_*}...`).
    // Even indices are text segments, odd indices are Rollup referenceIds.
    const quasis = [];
    const expressions = [];
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) {
        const raw = escapeForTemplateLiteral(parts[i]);
        quasis.push(
          b.templateElement({ raw, cooked: raw }, i === parts.length - 1)
        );
      } else {
        expressions.push(
          b.memberExpression(
            b.metaProperty(b.identifier("import"), b.identifier("meta")),
            b.identifier("ROLLUP_FILE_URL_" + parts[i])
          )
        );
      }
    }
    cssExpr = b.callExpression(b.identifier("unsafeCSS"), [
      b.templateLiteral(quasis, expressions),
    ]);
  }

  const elements = superClass
    ? [
        b.spreadElement(
          b.parenthesizedExpression(
            b.logicalExpression(
              "??",
              b.memberExpression(
                b.identifier(superClass),
                b.identifier("styles")
              ),
              b.arrayExpression([])
            )
          )
        ),
        cssExpr,
      ]
    : [cssExpr];

  // classProperty(key, value, typeAnnotation, static)
  return b.classProperty(
    b.identifier("styles"),
    b.arrayExpression(elements),
    null,
    true
  );
}
