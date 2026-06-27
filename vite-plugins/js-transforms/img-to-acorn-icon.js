// @ts-check
// Renames <img> to <acorn-icon> in html`` templates, updates img CSS selectors in css``
// templates, and injects a virtual:acorn-icon import.
// Port of src/transform/js.rs transform_img_to_acorn_icon.
//
// Run this BEFORE icon-template-import so img tags are intact and parse5 can see the
// full <img src="chrome://..."> in each quasi.

import recast from 'recast';
import * as t from '@babel/types';
import { parseFragment } from 'parse5';
import postcss from 'postcss';
import { parser } from './parser.js';

export const ACORN_ICON_VIRTUAL = 'virtual:acorn-icon';

/**
 * @param {string} code
 * @returns {string}
 */
export function transformImgToAcornIcon(code) {
  if (!code.includes('<img')) return code;

  const ast = recast.parse(code, { parser });
  let imgFound = false;

  // Pass 1: rename <img> → <acorn-icon> in html`` quasis
  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== 'Identifier' || tag.name !== 'html') return this.traverse(path);

      for (const elem of quasi.quasis) {
        if (!elem.value.raw.includes('<img')) continue;
        const renamed = renameImgInQuasi(elem.value.raw);
        if (renamed !== elem.value.raw) {
          elem.value.raw = renamed;
          elem.value.cooked = renamed;
          imgFound = true;
        }
      }
      return this.traverse(path);
    },
  });

  if (!imgFound) return code;

  // Pass 2: add acorn-icon alongside img in css`` selectors
  recast.visit(ast, {
    visitTaggedTemplateExpression(path) {
      const { tag, quasi } = path.node;
      if (tag.type !== 'Identifier' || tag.name !== 'css') return this.traverse(path);

      for (const elem of quasi.quasis) {
        if (!elem.value.raw.includes('img')) continue;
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

  const importNode = t.importDeclaration([], t.stringLiteral(ACORN_ICON_VIRTUAL));
  if (lastImportPath) {
    lastImportPath.insertAfter(importNode);
  } else {
    ast.program.body.unshift(importNode);
  }

  return recast.print(ast).code;
}

/**
 * Uses parse5 sourceCodeLocation to replace each <img ...> or <img .../> with
 * <acorn-icon ...></acorn-icon>, applying replacements in reverse order to preserve offsets.
 * @param {string} raw
 * @returns {string}
 */
function renameImgInQuasi(raw) {
  const frag = parseFragment(raw, { sourceCodeLocationInfo: true });
  const replacements = [];

  for (const node of walk(frag)) {
    if (node.nodeName !== 'img') continue;
    const loc = node.sourceCodeLocation;
    if (!loc) continue;

    const original = raw.slice(loc.startOffset, loc.endOffset);
    const inner = original.slice(4).trimEnd(); // strip `<img`
    const selfClose = inner.endsWith('/>');
    const attrs = selfClose ? inner.slice(0, -2).trimEnd() : inner.slice(0, -1).trimEnd();
    replacements.push({
      start: loc.startOffset,
      end: loc.endOffset,
      replacement: `<acorn-icon${attrs}></acorn-icon>`,
    });
  }

  if (replacements.length === 0) return raw;

  let result = raw;
  for (const { start, end, replacement } of [...replacements].reverse()) {
    result = result.slice(0, start) + replacement + result.slice(end);
  }
  return result;
}

/**
 * Processes CSS with PostCSS to add `acorn-icon` alongside `img` in rule selectors.
 * @param {string} css
 * @returns {string}
 */
function updateCssImgSelectors(css) {
  const root = postcss.parse(css);
  let changed = false;

  root.walkRules(rule => {
    if (rule.selector.includes(':has(img)')) {
      rule.selector = rule.selector.split(':has(img)').join(':has(img, acorn-icon)');
      changed = true;
    }

    // Word-boundary check on the PostCSS-parsed selector string (isolated from property values).
    const extra = rule.selectors
      .filter(s => /\bimg\b/.test(s) && !s.includes(':has(img)'))
      .map(s => s.replace(/\bimg\b/g, 'acorn-icon'));
    if (extra.length) {
      rule.selectors = [...rule.selectors, ...extra];
      changed = true;
    }
  });

  return changed ? root.toString() : css;
}

/** @param {import('parse5').DefaultTreeAdapterMap['parentNode']} node */
function* walk(node) {
  yield node;
  for (const child of node.childNodes ?? []) yield* walk(child);
}
