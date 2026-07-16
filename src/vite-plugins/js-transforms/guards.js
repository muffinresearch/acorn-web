// @ts-check
// AST transforms for Firefox-specific JS patterns.
// Port of src/transform/js_transform/ guard and removal transforms.

import recast from "recast";
import { parser } from "./parser.js";

// recast's traversal API expects ast-types nodes; b constructs new nodes in that shape.
const { builders: b } = recast.types;

/**
 * Wraps customElements.define("x", X) → if (!customElements.get("x")) { customElements.define("x", X); }
 * @param {string} code
 * @returns {string}
 */
export function guardCustomElements(code) {
  if (!code.includes("customElements.define")) {
    return code;
  }
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitExpressionStatement(path) {
      const { expression } = path.node;
      if (
        expression.type !== "CallExpression" ||
        expression.callee.type !== "MemberExpression" ||
        expression.callee.object.type !== "Identifier" ||
        expression.callee.object.name !== "customElements" ||
        expression.callee.property.type !== "Identifier" ||
        expression.callee.property.name !== "define"
      ) {
        return this.traverse(path);
      }

      const nameArg = expression.arguments[0];
      if (!nameArg || nameArg.type !== "StringLiteral") {
        return this.traverse(path);
      }

      const guard = b.ifStatement(
        b.unaryExpression(
          "!",
          b.callExpression(
            b.memberExpression(
              b.identifier("customElements"),
              b.identifier("get")
            ),
            [b.stringLiteral(nameArg.value)]
          )
        ),
        b.blockStatement([path.node])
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
  if (!code.includes("MozXULElement")) {
    return code;
  }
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
 * @param {import('ast-types/gen/kinds').ExpressionKind} expr
 */
function isMozXulInsertFTL(expr) {
  if (
    expr.type !== "CallExpression" &&
    expr.type !== "OptionalCallExpression"
  ) {
    return false;
  }
  const callee = expr.callee;
  if (
    callee.type !== "MemberExpression" &&
    callee.type !== "OptionalMemberExpression"
  ) {
    return false;
  }
  if (
    callee.property.type !== "Identifier" ||
    callee.property.name !== "insertFTLIfNeeded"
  ) {
    return false;
  }
  const obj = callee.object;
  // MozXULElement.insertFTLIfNeeded
  if (obj.type === "Identifier" && obj.name === "MozXULElement") {
    return true;
  }
  // window.MozXULElement?.insertFTLIfNeeded
  if (
    (obj.type === "MemberExpression" ||
      obj.type === "OptionalMemberExpression") &&
    obj.property.type === "Identifier" &&
    obj.property.name === "MozXULElement"
  ) {
    return true;
  }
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
  if (!code.includes("document.l10n")) {
    return code;
  }
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitExpressionStatement(path) {
      const { expression } = path.node;
      if (!isDocumentL10nCall(expression)) {
        return this.traverse(path);
      }

      const guard = b.ifStatement(
        b.memberExpression(b.identifier("document"), b.identifier("l10n")),
        b.blockStatement([path.node])
      );
      path.replace(guard);
      changed = true;
      return false;
    },
  });

  return changed ? recast.print(ast).code : code;
}

/** @param {import('ast-types/gen/kinds').ExpressionKind} node */
function isDocumentL10nCall(node) {
  if (node.type !== "CallExpression") {
    return false;
  }
  const { callee } = node;
  if (callee.type !== "MemberExpression") {
    return false;
  }
  const { object } = callee;
  return (
    object.type === "MemberExpression" &&
    object.object.type === "Identifier" &&
    object.object.name === "document" &&
    object.property.type === "Identifier" &&
    object.property.name === "l10n"
  );
}

// Components.utils — a privileged Gecko global that only exists in Firefox chrome.
const PRIVILEGED_GLOBALS = ["Cu"];

/**
 * Wraps bare `Cu.<member>` expressions in a typeof guard, so reading one (e.g.
 * `Cu.isInAutomation` as a boolean condition) doesn't throw a ReferenceError
 * outside Firefox chrome. Firefox source sometimes guards other privileged
 * globals the same way (see moz-input-folder.mjs's own `typeof Services !==
 * "undefined"` check for the same purpose) but doesn't consistently apply it —
 * this fills that gap generically rather than special-casing components.
 * @param {string} code
 * @returns {string}
 */
export function guardPrivilegedGlobalAccess(code) {
  if (!PRIVILEGED_GLOBALS.some((name) => code.includes(`${name}.`))) {
    return code;
  }
  const ast = recast.parse(code, { parser });
  let changed = false;

  recast.visit(ast, {
    visitMemberExpression(path) {
      const { node } = path;
      if (
        node.object.type !== "Identifier" ||
        !PRIVILEGED_GLOBALS.includes(node.object.name)
      ) {
        return this.traverse(path);
      }
      const guarded = b.logicalExpression(
        "&&",
        b.binaryExpression(
          "!==",
          b.unaryExpression("typeof", b.identifier(node.object.name)),
          b.stringLiteral("undefined")
        ),
        node
      );
      path.replace(guarded);
      changed = true;
      return false;
    },
  });

  return changed ? recast.print(ast).code : code;
}
