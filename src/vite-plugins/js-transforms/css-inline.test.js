// @ts-check
// css-inline.js has no prior test coverage (ported from the Rust pipeline's
// css_inline_transform.rs, which also had none). This covers the regression
// found while auditing README docs pages for rendering issues.

import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inlineCss } from "./css-inline.js";
import { makeResolverStub } from "../test-helpers.js";

const CSS_PATH = "/fake/firefox/toolkit/skin/moz-input-common.css";
const SVG_PATH = "/fake/firefox/toolkit/content/elements/moz-checkbox-icon.svg";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("inlineCss", () => {
  it("reconstructs a real unsafeCSS template expression even when the Rollup reference id contains non-word characters", () => {
    // Reference IDs aren't guaranteed to be \w-only (e.g. can contain $) — if the
    // placeholder-splitting regex fails to match, the literal placeholder text
    // (e.g. "__ROLLUP_FILE_URL_WHgA5$aC__") gets baked into the CSS as-is instead
    // of becoming a real `${import.meta.ROLLUP_FILE_URL_*}` expression, and the
    // browser requests that literal string as a URL and 404s.
    vi.spyOn(fs, "readFileSync").mockImplementation((filePath) => {
      if (filePath === CSS_PATH) {
        return 'input[type="checkbox"]:checked { background-image: url("chrome://global/content/elements/moz-checkbox-icon.svg"); -moz-context-properties: fill; fill: currentColor; }';
      }
      return '<svg><path fill="context-fill"/></svg>';
    });
    const resolver = makeResolverStub({
      "chrome://global/skin/moz-input-common.css": CSS_PATH,
      "chrome://global/content/elements/moz-checkbox-icon.svg": SVG_PATH,
    });
    const emitFile = vi.fn(() => "WHgA5$aC");
    const code = `
class MozCheckbox extends MozLitElement {
  render() {
    return html\`<link rel="stylesheet" href="chrome://global/skin/moz-input-common.css" />\`;
  }
}
`;

    const result = inlineCss(
      code,
      "/fake/firefox/toolkit/widgets/moz-checkbox/moz-checkbox.mjs",
      resolver,
      emitFile
    );

    expect(result).not.toContain("__ROLLUP_FILE_URL_");
    expect(result).toContain("unsafeCSS");
    expect(result).toContain("import.meta.ROLLUP_FILE_URL_WHgA5$aC");
  });
});
