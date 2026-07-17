// @ts-check
// img-to-acorn-icon.js had no prior test coverage. This covers two regressions found in
// docs/story pages: moz-promo's decorative `imageSrc` <img>, and moz-visual-picker's
// stories.mjs literal-src decorative illustration — both were being unconditionally
// rewritten to <acorn-icon>, which renders `src` as a solid-currentColor CSS mask —
// appropriate for small monochrome icons, but it made the full-color art invisible.

import { describe, expect, it } from "vitest";
import { transformImgToAcornIcon } from "./img-to-acorn-icon.js";

describe("transformImgToAcornIcon", () => {
  it("rewrites an <img> bound to an iconSrc-like property to <acorn-icon>", () => {
    const code = `
class MozButton extends MozLitElement {
  render() {
    return html\`<img src=\${this.iconSrc} role="presentation" />\`;
  }
}
`;
    const result = transformImgToAcornIcon(code);
    expect(result).toContain("<acorn-icon");
    expect(result).not.toContain("<img");
    expect(result).toContain('import "virtual:acorn-icon"');
  });

  it("rewrites an <img> with a literal chrome:// icon src to <acorn-icon>", () => {
    const code = `
class MozBoxButton extends MozLitElement {
  render() {
    return html\`<img src="chrome://global/skin/icons/arrow-right.svg" />\`;
  }
}
`;
    const result = transformImgToAcornIcon(code);
    expect(result).toContain("<acorn-icon");
    expect(result).not.toContain("<img");
  });

  it("leaves an <img> with a literal chrome:// decorative-art src untouched", () => {
    // moz-visual-picker's stories.mjs demo card and moz-box-item's stories.mjs demo
    // message both use a literal src pointing to a full-color illustration outside the
    // /icons/ directory — not a monochrome context-fill icon.
    const code = `
class MozVisualPickerStories {
  render() {
    return html\`<img src="chrome://browser/content/profiles/assets/system-theme-background.svg" />\`;
  }
}
`;
    const result = transformImgToAcornIcon(code);
    expect(result).toContain("<img");
    expect(result).not.toContain("<acorn-icon");
  });

  it("leaves an <img> bound to an imageSrc-like property untouched", () => {
    // moz-promo's decorative illustration — not a monochrome icon that can be
    // faithfully reproduced as a CSS mask.
    const code = `
class MozPromo extends MozLitElement {
  imageTemplate() {
    return html\`<div class="image-container"><img src=\${this.imageSrc} alt="" /></div>\`;
  }
}
`;
    const result = transformImgToAcornIcon(code);
    expect(result).toContain("<img");
    expect(result).not.toContain("<acorn-icon");
    expect(result).not.toContain("virtual:acorn-icon");
  });

  it("returns the code unchanged when there is no <img>", () => {
    const code = "const x = 42;";
    expect(transformImgToAcornIcon(code)).toBe(code);
  });
});
