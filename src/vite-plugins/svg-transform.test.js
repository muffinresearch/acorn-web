// @ts-check
// svg-transform.js had no prior test coverage. This covers the regression found on
// moz-checkbox: its checkmark SVG uses stroke="context-stroke" (fill="none", no fill
// attribute at all), which applySvgContextFill didn't rewrite — "context-stroke" is not
// a valid paint value outside Firefox, so the checkmark stroke resolved to nothing and
// the checked checkbox rendered with no visible checkmark.
//
// Firefox's own CSS uses `stroke: light-dark(white, black)` for these icons — a single
// static color would be invisible/wrong-contrast in one of the two color schemes, so the
// fix bakes a `@media (prefers-color-scheme: dark)` rule into the SVG itself instead of
// hardcoding one color.

import { describe, expect, it } from "vitest";
import { applySvgContextFill, transformSvgContent } from "./svg-transform.js";

describe("applySvgContextFill", () => {
  it('rewrites fill="context-fill" to a real color', () => {
    const svg = '<path fill="context-fill" d="M0 0h1v1H0z"/>';
    expect(applySvgContextFill(svg)).toBe(
      '<path fill="black" d="M0 0h1v1H0z"/>'
    );
  });

  it('rewrites stroke="context-stroke" to a dark-mode-aware color', () => {
    const svg =
      '<svg fill="none"><path d="M9.5 1 4 7.5l-3-3" stroke="context-stroke" stroke-width="2"/></svg>';
    const result = applySvgContextFill(svg);
    expect(result).not.toContain('stroke="context-stroke');
    // Static fallback (used by SVG viewers that don't apply the injected <style>).
    expect(result).toContain('stroke="white"');
    // Class-driven so the injected <style> can override per color scheme.
    expect(result).toContain('class="acorn-icon-stroke"');
    expect(result).toContain(".acorn-icon-stroke{stroke:#fff}");
    expect(result).toContain("@media (prefers-color-scheme:dark)");
    expect(result).toContain(".acorn-icon-stroke{stroke:#000}");
  });

  it("merges the marker class into an existing class attribute", () => {
    const svg =
      '<svg><path class="checkmark" stroke="context-stroke" d="M0 0"/></svg>';
    const result = applySvgContextFill(svg);
    expect(result).toContain('class="checkmark acorn-icon-stroke"');
  });

  it('strips stroke-opacity="context-stroke-opacity"', () => {
    const svg =
      '<path stroke="context-stroke" stroke-opacity="context-stroke-opacity"/>';
    const result = applySvgContextFill(svg);
    expect(result).not.toContain("stroke-opacity");
  });
});

describe("transformSvgContent", () => {
  it("makes the moz-checkbox checkmark visible in both color schemes outside Firefox", () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="9" viewBox="0 0 11 9" fill="none">\n' +
      '  <path d="M9.5 1 4 7.5l-3-3" stroke="context-stroke" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>\n' +
      "</svg>\n";
    const result = transformSvgContent(svg);
    expect(result).not.toContain('stroke="context-stroke');
    expect(result).toContain("@media (prefers-color-scheme:dark)");
  });
});
