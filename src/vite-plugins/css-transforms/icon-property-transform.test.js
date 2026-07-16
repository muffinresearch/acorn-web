// @ts-check
// Port of the #[cfg(test)] module in src/transform/css_transform/icon_property_transform.rs
// (removed in fe840c1 along with the rest of the Rust pipeline).

import { describe, expect, it } from "vitest";
import { transformIconProperties } from "./icon-property-transform.js";

describe("transformIconProperties", () => {
  it("converts background-image to mask-image", () => {
    const input = `.rating-star {
  background-image: url("../../assets/rating-star.svg#empty");
  background-position: center;
  background-repeat: no-repeat;
  background-size: 16px 16px;
  fill: var(--icon-color);
  -moz-context-properties: fill;
}`;
    const result = transformIconProperties(input);
    expect(result).toContain("mask-image");
    expect(result).toContain("-webkit-mask-image");
    expect(result).toContain("mask-size");
    expect(result).toContain("mask-repeat");
    expect(result).toContain("mask-position");
    expect(result).toContain("background-color: var(--icon-color)");
    expect(result).not.toContain("background-image");
    expect(result).not.toContain("-moz-context-properties");
    expect(result).not.toContain("fill:");
  });

  it("handles context properties without a background image", () => {
    const input = `.icon {
  -moz-context-properties: fill, stroke;
  fill: currentColor;
  stroke: currentColor;
  color: var(--icon-color);
}`;
    const result = transformIconProperties(input);
    expect(result).not.toContain("-moz-context-properties");
    expect(result).not.toContain("fill:");
    expect(result).not.toContain("stroke:");
    expect(result).toContain("color: var(--icon-color)");
  });

  it("converts fill to color when no color declaration exists", () => {
    const input = `.chevron-icon, #heading-icon {
  -moz-context-properties: fill;
  fill: currentColor;
  width: 16px;
}`;
    const result = transformIconProperties(input);
    expect(result).not.toContain("-moz-context-properties");
    expect(result).toContain("color: currentColor");
    expect(result).toContain("width: 16px");
  });

  it("converts content: url(*.svg) to a mask-image approach", () => {
    const input = `a {
  content: url("../assets/arrow-right-12.svg");
  display: inline-flex;
  height: var(--breadcrumb-icon-size);
  -moz-context-properties: fill;
  fill: currentColor;
}`;
    const result = transformIconProperties(input);
    expect(result).toContain('content: "";');
    expect(result).toContain('mask-image: url("../assets/arrow-right-12.svg")');
    expect(result).toContain("-webkit-mask-image");
    expect(result).toContain("mask-size: contain");
    expect(result).toContain("background-color: currentColor");
    expect(result).not.toContain("-moz-context-properties");
  });

  it("leaves CSS unchanged when there is no SVG or -moz-context-properties", () => {
    const input = `.normal {
  background-image: url("pattern.png");
  color: red;
}`;
    expect(transformIconProperties(input)).toBe(input);
  });

  it("transforms nested rules that use context properties", () => {
    const input = `.parent {
  & .child {
    background-image: url("../../assets/icon.svg");
    -moz-context-properties: fill;
    fill: currentColor;
  }
}`;
    const result = transformIconProperties(input);
    expect(result).toContain("mask-image");
    expect(result).toContain("background-color: currentColor");
    expect(result).not.toContain("-moz-context-properties");
  });

  it("converts a background-image var() fallback containing an svg url", () => {
    const input = `.chevron {
  background-image: var(--icon, url("../../assets/arrow.svg"));
}`;
    const result = transformIconProperties(input);
    expect(result).toContain("mask-image");
    expect(result).not.toContain("background-image");
  });

  it("converts fill to background-color when the background-image lives in a sibling rule with the same selector", () => {
    // Firefox commonly splits a repeated selector into separate rule blocks —
    // layout properties, icon properties, and state variants each get their own
    // block. The background-image and the -moz-context-properties/fill pair
    // never share a single Rule node here, unlike the other tests above.
    const input = `.chevron-icon {
  background-image: url("chrome://global/skin/icons/arrow-down.svg");

  details[open] & {
    background-image: url("chrome://global/skin/icons/arrow-up.svg");
  }
}

.chevron-icon {
  background-position: center;
  background-repeat: no-repeat;
}

.chevron-icon,
#heading-icon {
  -moz-context-properties: fill;
  fill: currentColor;
  width: 16px;
}`;
    const result = transformIconProperties(input);
    expect(result).not.toContain("-moz-context-properties");
    expect(result).not.toContain("fill:");
    expect(result).toContain("background-color: currentColor");
    expect(result).not.toMatch(/(?<!background-)color: currentColor/);
  });

  it("removes fill and stroke declarations alongside -moz-context-properties", () => {
    const input = `img {
  -moz-context-properties: fill, fill-opacity, stroke;
  fill: var(--button-icon-fill);
  stroke: var(--button-icon-stroke);
  fill-opacity: 0.5;
}`;
    const result = transformIconProperties(input);
    expect(result).not.toContain("-moz-context-properties");
    expect(result).not.toContain("stroke:");
    expect(result).not.toContain("fill-opacity:");
    expect(result).toContain("color: var(--button-icon-fill)");
  });
});
