// @ts-check
// Inlines <link rel="stylesheet"> tags in html`` templates as static styles = [css`...`].
// Port of src/transform/js_transform/css_inline_transform.rs.
//
// Uses recast + @babel/parser to traverse the AST.
// Uses a regex to remove link tags cleanly (parse5 would close any half-open element
// at an expression boundary and corrupt the template quasi string).
// Uses @babel/types to build the static styles ClassProperty node without string escaping.

import fs from 'node:fs';
import path from 'node:path';
import recast from 'recast';
import * as t from '@babel/types';
import postcss from 'postcss';
import { parser } from './parser.js';
import iconPropertyPlugin from '../css-transforms/icon-property-transform.js';
import { createChromeUrlRewriter } from '../css-transforms/chrome-url-rewriter.js';
import { inlineChromeAtImports } from '../css-transforms/chrome-import-inliner.js';

/**
 * @param {string} code
 * @param {string} id - absolute path of the JS file being transformed
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @returns {string}
 */
export function inlineCss(code, id, resolver) {
  if (!code.includes('<link') || !code.includes('stylesheet')) return code;

  const ast = recast.parse(code, { parser });
  let changed = false;

  // Build a position-indexed map of ClassBody → superClassName by walking the AST
  // top-down. This avoids relying on recast's parentPath chain (which can be unreliable
  // for deeply nested nodes when ast-types and @babel/parser node shapes differ).
  /** @type {Array<{ classBody: object, superClassName: string | null }>} */
  const classEntries = [];
  (function collectClasses(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      const superName = node.superClass?.type === 'Identifier' ? node.superClass.name : null;
      classEntries.push({ classBody: node.body, superClassName: superName });
    }
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'loc' || key === 'start' || key === 'end') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const item of val) if (item && typeof item === 'object') collectClasses(item);
      } else if (val && typeof val === 'object' && val.type) {
        collectClasses(val);
      }
    }
  }(ast.program));

  /** @param {object} templateNode - the TaggedTemplateExpression node */
  function findEnclosingClassBody(templateNode) {
    const pos = templateNode.start;
    // Find the innermost class whose body contains this position
    let best = null;
    for (const entry of classEntries) {
      const cb = entry.classBody;
      if (cb.start <= pos && pos <= cb.end) {
        if (!best || (cb.end - cb.start) < (best.classBody.end - best.classBody.start)) {
          best = entry;
        }
      }
    }
    return best;
  }

  // Track CSS blocks per ClassBody node so we can add static styles once per class.
  /** @type {Map<object, { cssBlocks: string[], superClassName: string | null }>} */
  const classCssMap = new Map();

  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== 'Identifier' || tag.name !== 'html') return this.traverse(path);

      const cssBlocksForTemplate = [];

      for (const elem of quasi.quasis) {
        const raw = elem.value.raw;
        if (!raw.includes('<link') || !raw.includes('stylesheet')) continue;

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
          if (!tagStr.includes('stylesheet')) continue;

          const hrefMatch = tagStr.match(/href=["']([^"']+)["']/);
          if (hrefMatch) {
            const cssPath = resolveCssPath(hrefMatch[1], id, resolver);
            if (cssPath) {
              const rawCss = fs.readFileSync(cssPath, 'utf8');
              cssBlocksForTemplate.push(transformCss(rawCss, cssPath, resolver).trim());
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
          const entry = classCssMap.get(classBody) ?? { cssBlocks: [], superClassName };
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
      (el) => el.type === 'ClassProperty' && el.static && el.key?.name === 'styles'
    );
    if (!alreadyHasStyles) {
      classBody.body.push(buildStylesProp(cssBlocks.join('\n\n'), superClassName));
      changed = true;
    }
  }

  // Ensure `css` is imported from lit.all.mjs if we injected css`` expressions
  if (classCssMap.size > 0) {
    ensureCssImport(ast);
  }

  return changed ? recast.print(ast).code : code;
}

/**
 * Full CSS pipeline: rewrite @imports, icon property transform, chrome:// URL rewrite.
 * @param {string} css
 * @param {string} cssPath
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @returns {string}
 */
function transformCss(css, cssPath, resolver) {
  const { code: inlined } = inlineChromeAtImports(css, cssPath, resolver);
  const processor = postcss([iconPropertyPlugin, createChromeUrlRewriter(resolver)]);
  return processor.process(inlined, { from: cssPath }).css;
}

/**
 * @param {string} href
 * @param {string} fileId
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @returns {string | null}
 */
function resolveCssPath(href, fileId, resolver) {
  if (resolver.isInternalUrl(href)) return resolver.resolveUrl(href);
  const p = path.resolve(path.dirname(fileId), href);
  return fs.existsSync(p) ? p : null;
}

/**
 * Ensures `css` is imported from lit.all.mjs (or wherever LitElement comes from).
 * If a lit.all.mjs import exists without `css`, adds it. If none exists, adds a new import.
 * @param {object} ast
 */
function ensureCssImport(ast) {
  const body = ast.program.body;
  // Find an existing import from lit.all.mjs
  for (const node of body) {
    if (node.type !== 'ImportDeclaration') continue;
    const src = node.source.value;
    if (!src.includes('lit.all') && !src.includes('lit-all')) continue;
    // Check if css is already imported
    const hasCss = node.specifiers.some(
      (s) => s.type === 'ImportSpecifier' && s.imported?.name === 'css'
    );
    if (!hasCss) {
      node.specifiers.push(
        t.importSpecifier(t.identifier('css'), t.identifier('css'))
      );
    }
    return;
  }
  // No lit.all.mjs import found — insert a new one at the top
  const newImport = t.importDeclaration(
    [t.importSpecifier(t.identifier('css'), t.identifier('css'))],
    t.stringLiteral('lit.all.mjs')
  );
  body.unshift(newImport);
}

/**
 * Builds: static styles = [...(SuperClass.styles ?? []), css`...`]
 * @param {string} cssContent
 * @param {string | null} superClass
 */
function buildStylesProp(cssContent, superClass) {
  // Escape characters that are special in JS template literals.
  // @babel/types validates `raw` by parsing it as a template string — backticks
  // in CSS comments would otherwise terminate parsing early ("Invalid raw").
  const raw = cssContent
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');

  const cssTagged = t.taggedTemplateExpression(
    t.identifier('css'),
    t.templateLiteral(
      [t.templateElement({ raw }, true)],
      []
    )
  );

  const elements = superClass
    ? [
        t.spreadElement(
          t.parenthesizedExpression(
            t.logicalExpression(
              '??',
              t.memberExpression(t.identifier(superClass), t.identifier('styles')),
              t.arrayExpression([])
            )
          )
        ),
        cssTagged,
      ]
    : [cssTagged];

  // classProperty(key, value, typeAnnotation, decorators, computed, static)
  return t.classProperty(
    t.identifier('styles'),
    t.arrayExpression(elements),
    null,
    null,
    false,
    true
  );
}
