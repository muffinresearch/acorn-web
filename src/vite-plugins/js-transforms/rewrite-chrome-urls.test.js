// @ts-check
// Port of src/transform/js.rs::test_chrome_url_replacement_in_js and the
// replace_chrome_urls cases from src/utils/url.rs, both removed in fe840c1.
// rewriteRemainingChromeUrls is the current equivalent — the final sweep that replaces
// any chrome:// / resource:// URL left in JS source after the AST-based transforms.

import { describe, expect, it, vi } from "vitest";
import { rewriteRemainingChromeUrls } from "./rewrite-chrome-urls.js";
import { makeResolverStub } from "../test-helpers.js";

describe("rewriteRemainingChromeUrls", () => {
  it("replaces a chrome:// URL in a string literal with a relative path", () => {
    const resolver = makeResolverStub({
      "chrome://global/skin/icon.png": "/fake/firefox/toolkit/skin/icon.png",
    });
    const code = `const url = "chrome://global/skin/icon.png";`;
    const result = rewriteRemainingChromeUrls(
      code,
      "/fake/firefox/dist/components/moz-x.mjs",
      resolver,
      () => "ref"
    );
    expect(result).not.toContain("chrome://global/skin/icon.png");
    expect(result).toContain("icon.png");
  });

  it("returns the code unchanged when there is no chrome:// or resource:// URL", () => {
    const resolver = makeResolverStub({});
    const code = "const x = 42;";
    expect(
      rewriteRemainingChromeUrls(
        code,
        "/fake/firefox/dist/x.mjs",
        resolver,
        () => "ref"
      )
    ).toBe(code);
  });

  it("leaves an unresolvable chrome:// URL untouched", () => {
    // rewriteRemainingChromeUrls warns rather than throws on an unmapped URL, so it
    // doesn't break the build over demo/story content outside the mapped tree.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolver = makeResolverStub({});
    const code = `const url = "chrome://unknown/skin/missing.png";`;
    const result = rewriteRemainingChromeUrls(
      code,
      "/fake/firefox/dist/x.mjs",
      resolver,
      () => "ref"
    );
    expect(result).toBe(code);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "no mapping for chrome://unknown/skin/missing.png"
      )
    );
    warn.mockRestore();
  });

  it("preserves a fragment suffix when replacing a resolved URL", () => {
    const resolver = makeResolverStub({
      "chrome://global/skin/star.png": "/fake/firefox/toolkit/skin/star.png",
    });
    const code = `const url = "chrome://global/skin/star.png#full";`;
    const result = rewriteRemainingChromeUrls(
      code,
      "/fake/firefox/dist/x.mjs",
      resolver,
      () => "ref"
    );
    expect(result).toContain("#full");
    expect(result).not.toContain("chrome://");
  });
});
