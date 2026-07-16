// @ts-check
// Port of src/transform/js.rs::test_chrome_url_replacement_in_js and the
// replace_chrome_urls cases from src/utils/url.rs, both removed in fe840c1.
// rewriteRemainingChromeUrls is the current equivalent — the final sweep that replaces
// any chrome:// / resource:// URL left in JS source after the AST-based transforms.

import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rewriteRemainingChromeUrls } from "./rewrite-chrome-urls.js";
import { makeResolverStub } from "../test-helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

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

  it("resolves a nested chrome:// @import inside a CSS file emitted as a dist asset", () => {
    // panel-list.mjs assigns its stylesheet URL to a variable (`let cssPath = "chrome://...";`)
    // rather than using it directly in a <link href="..."> literal, so it's handled by this
    // final sweep rather than css-inline.js. The referenced panel-list.css itself starts with
    // `@import url("chrome://global/content/elements/panel-list.tokens.css");` — without
    // running the imported CSS through the same @import-resolving pipeline standalone
    // stylesheets get, that nested chrome:// URL is emitted to dist verbatim and the browser
    // blocks loading it.
    const cssPath =
      "/fake/firefox/toolkit/content/widgets/panel-list/panel-list.css";
    const tokensPath =
      "/fake/firefox/toolkit/content/widgets/panel-list/panel-list.tokens.css";
    vi.spyOn(fs, "readFileSync").mockImplementation((filePath) => {
      if (filePath === cssPath) {
        return '@import url("chrome://global/content/elements/panel-list.tokens.css");\n.panel-list { color: red; }';
      }
      if (filePath === tokensPath) {
        return ":root { --panel-background: white; }";
      }
      throw new Error(`unexpected readFileSync: ${filePath}`);
    });
    const resolver = makeResolverStub({
      "chrome://global/content/elements/panel-list.css": cssPath,
      "chrome://global/content/elements/panel-list.tokens.css": tokensPath,
    });
    /** @type {Array<{ fileName: string, source: string }>} */
    const emitted = [];
    const emitFile = (opts) => {
      emitted.push(opts);
      return "ref1";
    };
    const code = `let cssPath = "chrome://global/content/elements/panel-list.css";`;

    const result = rewriteRemainingChromeUrls(
      code,
      "/fake/firefox/dist/components/panel-list/panel-list.mjs",
      resolver,
      emitFile,
      "/fake/firefox"
    );

    expect(result).not.toContain("chrome://");
    expect(result).toContain("import.meta.ROLLUP_FILE_URL_ref1");

    const panelListCall = emitted.find((opts) =>
      opts.fileName.endsWith("panel-list.css")
    );
    expect(panelListCall?.source).not.toContain("chrome://");
  });
});
