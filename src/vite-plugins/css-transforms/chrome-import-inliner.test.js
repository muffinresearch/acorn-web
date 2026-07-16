// @ts-check
// Port of src/transform/css.rs::test_import_url_replacement, removed in fe840c1 along
// with the rest of the Rust pipeline. emitAndRewriteChromeAtImports is the current
// equivalent for standalone CSS: it emits the imported chrome:// stylesheet as a dist
// asset and rewrites the @import to a relative path. fs.readFileSync is stubbed rather
// than backed by a real fixture file, matching the pure, disk-free Rust test.

import fs from "node:fs";
import postcss from "postcss";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emitAndRewriteChromeAtImports,
  inlineChromeAtImports,
} from "./chrome-import-inliner.js";
import { makeResolverStub } from "../test-helpers.js";

const FIREFOX_ROOT = "/fake/firefox";
const CSS_FILE = "/fake/firefox/toolkit/widgets/moz-x.css";
const TOKENS_FILE = "/fake/firefox/toolkit/skin/design-tokens.css";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("emitAndRewriteChromeAtImports", () => {
  it("emits the imported stylesheet as an asset and rewrites the @import to a relative path", () => {
    vi.spyOn(fs, "readFileSync").mockReturnValue(":root { --accent: blue; }");
    const resolver = makeResolverStub({
      "chrome://global/skin/design-tokens.css": TOKENS_FILE,
    });
    const emitFile = vi.fn(({ fileName }) => fileName);
    const processor = postcss([]);

    const css = `@import url("chrome://global/skin/design-tokens.css");`;
    const result = emitAndRewriteChromeAtImports(
      css,
      CSS_FILE,
      FIREFOX_ROOT,
      resolver,
      emitFile,
      processor
    );

    expect(result).not.toContain("chrome://");
    expect(emitFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: "assets/toolkit/skin/design-tokens.css",
      })
    );
  });
});

describe("inlineChromeAtImports", () => {
  it("inlines the imported stylesheet content in place of the @import", () => {
    vi.spyOn(fs, "readFileSync").mockReturnValue(":root { --accent: blue; }");
    const resolver = makeResolverStub({
      "chrome://global/skin/design-tokens.css": TOKENS_FILE,
    });

    const css = `@import url("chrome://global/skin/design-tokens.css");`;
    const { code } = inlineChromeAtImports(css, CSS_FILE, resolver);

    expect(code).not.toContain("@import");
    expect(code).not.toContain("chrome://");
    expect(code).toContain("--accent: blue");
  });
});
