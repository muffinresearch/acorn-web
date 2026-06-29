// @ts-check
// AST transforms for Firefox-specific JS patterns.
// Port of src/transform/js_transform/ guard and removal transforms.

import recast from 'recast';
import * as t from '@babel/types';
import { parser } from './parser.js';

/**
 * Wraps customElements.define("x", X) → if (!customElements.get("x")) { customElements.define("x", X); }
 * @param {string} code
 * @returns {string}
 */
export function guardCustomElements(code) {
  if (!code.includes('customElements.define')) return code;
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitExpressionStatement(path) {
      const { expression } = path.node;
      if (
        expression.type !== 'CallExpression' ||
        expression.callee.type !== 'MemberExpression' ||
        expression.callee.object.type !== 'Identifier' ||
        expression.callee.object.name !== 'customElements' ||
        expression.callee.property.type !== 'Identifier' ||
        expression.callee.property.name !== 'define'
      ) return this.traverse(path);

      const nameArg = expression.arguments[0];
      if (!nameArg || nameArg.type !== 'StringLiteral') return this.traverse(path);

      const guard = t.ifStatement(
        t.unaryExpression('!',
          t.callExpression(
            t.memberExpression(t.identifier('customElements'), t.identifier('get')),
            [t.stringLiteral(nameArg.value)]
          )
        ),
        t.blockStatement([path.node])
      );
      path.replace(guard);
      changed = true;
      return false;
    },
  });

  return changed ? recast.print(ast).code : code;
}

/**
 * Removes MozXULElement.insertFTLIfNeeded(...) statements entirely.
 * @param {string} code
 * @returns {string}
 */
export function removeMozXulStatements(code) {
  if (!code.includes('MozXULElement')) return code;
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitExpressionStatement(path) {
      if (isMozXulInsertFTL(path.node.expression)) {
        path.prune();
        changed = true;
        return false;
      }
      return this.traverse(path);
    },
  });

  return changed ? recast.print(ast).code : code;
}

/**
 * Matches both:
 *   MozXULElement.insertFTLIfNeeded(...)
 *   window.MozXULElement?.insertFTLIfNeeded(...)  (optional call / member)
 * @param {import('@babel/types').Expression} expr
 */
function isMozXulInsertFTL(expr) {
  if (expr.type !== 'CallExpression' && expr.type !== 'OptionalCallExpression') return false;
  const callee = expr.callee;
  if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') return false;
  if (callee.property.type !== 'Identifier' || callee.property.name !== 'insertFTLIfNeeded') return false;
  const obj = callee.object;
  // MozXULElement.insertFTLIfNeeded
  if (obj.type === 'Identifier' && obj.name === 'MozXULElement') return true;
  // window.MozXULElement?.insertFTLIfNeeded
  if (
    (obj.type === 'MemberExpression' || obj.type === 'OptionalMemberExpression') &&
    obj.property.type === 'Identifier' &&
    obj.property.name === 'MozXULElement'
  ) return true;
  return false;
}

/**
 * Wraps document.l10n.* call statements in if (document.l10n) { ... }
 * Only expression statements are guarded — uses as values (await, return, assignment) are not,
 * as wrapping them would require rewriting to a ternary. In practice Firefox source only uses
 * document.l10n as a fire-and-forget call statement.
 * @param {string} code
 * @returns {string}
 */
export function guardDocumentL10n(code) {
  if (!code.includes('document.l10n')) return code;
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitExpressionStatement(path) {
      const { expression } = path.node;
      if (!isDocumentL10nCall(expression)) return this.traverse(path);

      const guard = t.ifStatement(
        t.memberExpression(t.identifier('document'), t.identifier('l10n')),
        t.blockStatement([path.node])
      );
      path.replace(guard);
      changed = true;
      return false;
    },
  });

  return changed ? recast.print(ast).code : code;
}

/** @param {import('@babel/types').Expression} node */
function isDocumentL10nCall(node) {
  if (node.type !== 'CallExpression') return false;
  const { callee } = node;
  if (callee.type !== 'MemberExpression') return false;
  const { object } = callee;
  return (
    object.type === 'MemberExpression' &&
    object.object.type === 'Identifier' &&
    object.object.name === 'document' &&
    object.property.type === 'Identifier' &&
    object.property.name === 'l10n'
  );
}
