// @ts-check
// Port of the relevant #[cfg(test)] cases from src/transform/js.rs
// (removed in fe840c1 along with the rest of the Rust pipeline).

import { describe, expect, it } from "vitest";
import {
  guardCustomElements,
  guardDocumentL10n,
  guardPrivilegedGlobalAccess,
  removeMozXulStatements,
} from "./guards.js";

describe("guardCustomElements", () => {
  it("wraps customElements.define in an existence guard", () => {
    const code = `customElements.define("moz-button", MozButton);`;
    const result = guardCustomElements(code);
    expect(result).toBe(
      'if (!customElements.get("moz-button")) {\n  customElements.define("moz-button", MozButton);\n}'
    );
  });

  it("leaves code unchanged when there is no customElements.define call", () => {
    const code = "const x = 42;";
    expect(guardCustomElements(code)).toBe(code);
  });
});

describe("removeMozXulStatements", () => {
  it("removes an optional-chained MozXULElement.insertFTLIfNeeded call", () => {
    const code = `import { LitElement } from "../../dependencies/lit.mjs";
window.MozXULElement?.insertFTLIfNeeded("toolkit/global/mozButton.ftl");
const x = 1;
`;
    const result = removeMozXulStatements(code);
    expect(result).toBe(
      'import { LitElement } from "../../dependencies/lit.mjs";\nconst x = 1;\n'
    );
  });

  it("removes a direct-access MozXULElement.insertFTLIfNeeded call", () => {
    const code = `import { LitElement } from "../../dependencies/lit.mjs";
MozXULElement.insertFTLIfNeeded("toolkit/global/mozFoo.ftl");
`;
    const result = removeMozXulStatements(code);
    expect(result).toBe(
      'import { LitElement } from "../../dependencies/lit.mjs";\n'
    );
  });

  it("leaves code unchanged when there is no MozXULElement call", () => {
    const code = "const x = 42;";
    expect(removeMozXulStatements(code)).toBe(code);
  });
});

describe("guardDocumentL10n", () => {
  it("wraps standalone document.l10n calls in an if (document.l10n) guard", () => {
    const code = `    document.l10n.setAttributes(this, "my-link-text");
    document.l10n.translateFragment(this);
`;
    const result = guardDocumentL10n(code);
    expect(result).toBe(
      "    if (document.l10n) {\n" +
        '        document.l10n.setAttributes(this, "my-link-text");\n' +
        "    }\n" +
        "\n" +
        "    if (document.l10n) {\n" +
        "        document.l10n.translateFragment(this);\n" +
        "    }\n"
    );
  });

  it("leaves code unchanged when there is no document.l10n call", () => {
    const code = "const x = 42;\n";
    expect(guardDocumentL10n(code)).toBe(code);
  });
});

describe("guardPrivilegedGlobalAccess", () => {
  it("wraps Cu.isInAutomation in a typeof guard", () => {
    // Cu (Components.utils) only exists in Firefox chrome. moz-input-folder.mjs
    // checks Cu.isInAutomation from a passive property-changed callback, so this
    // throws a ReferenceError just from setting `value` — no user interaction,
    // no file-picker click, required to trigger it.
    const code = `if (Cu.isInAutomation && path?.includes("/")) {\n  warn();\n}`;
    const result = guardPrivilegedGlobalAccess(code);
    expect(result).toBe(
      'if (typeof Cu !== "undefined" && Cu.isInAutomation && path?.includes("/")) {\n  warn();\n}'
    );
  });

  it("leaves code unchanged when there is no privileged global access", () => {
    const code = "const x = 42;";
    expect(guardPrivilegedGlobalAccess(code)).toBe(code);
  });
});
