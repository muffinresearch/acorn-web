// @ts-check
// Port of src/transform/css.rs::test_url_property_replacement and
// test_passthrough_no_replacements, removed in fe840c1 along with the rest of the
// Rust pipeline. createChromeUrlRewriter is the current equivalent of the lightningcss
// URL visitor that rewrote url(chrome://...) references. fs.readFileSync is stubbed
// rather than backed by real fixture files, matching the pure, disk-free Rust tests.

import fs from "node:fs";
import postcss from "postcss";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChromeUrlRewriter } from "./chrome-url-rewriter.js";
import { makeResolverStub } from "../test-helpers.js";

const FIREFOX_ROOT = "/fake/firefox";
const CSS_FILE = "/fake/firefox/toolkit/widgets/moz-x.css";
const SVG_FILE = "/fake/firefox/toolkit/skin/icon.svg";
const PNG_FILE = "/fake/firefox/browser/branding/unofficial/content/logo.png";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createChromeUrlRewriter", () => {
  it("rewrites a chrome:// SVG background-image url to a relative asset path", () => {
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      '<svg><path fill="context-fill"/></svg>'
    );
    const resolver = makeResolverStub({
      "chrome://global/skin/icon.svg": SVG_FILE,
    });
    const emitFile = ({ fileName }) => fileName;
    const plugin = createChromeUrlRewriter(resolver, {
      firefoxRoot: FIREFOX_ROOT,
      emitFile,
    });
    const css = `.icon { background-image: url("chrome://global/skin/icon.svg"); }`;
    const result = postcss([plugin]).process(css, { from: CSS_FILE }).css;
    expect(result).not.toContain("chrome://");
    expect(result).toContain("icons/icon.svg");
  });

  it("emits a non-SVG chrome:// asset (CSS-in-JS mode) instead of a bare relative path", () => {
    // No firefoxRoot — this is the CSS-in-JS mode css-inline.js uses. The
    // referenced file (e.g. browser/branding/) is often outside the extraction
    // scope, so a relative path from the source file's location would 404;
    // the asset has to be emitted and referenced via a Rollup placeholder.
    vi.spyOn(fs, "readFileSync").mockReturnValue(Buffer.from("fake-png-bytes"));
    const resolver = makeResolverStub({
      "chrome://branding/content/logo.png": PNG_FILE,
    });
    const emitFile = vi.fn(() => "ref123");
    const plugin = createChromeUrlRewriter(resolver, { emitFile });
    const css = `.logo { background: url("chrome://branding/content/logo.png"); }`;
    const result = postcss([plugin]).process(css, { from: CSS_FILE }).css;
    expect(result).toContain("__ROLLUP_FILE_URL_ref123__");
    expect(result).not.toContain("chrome://");
    expect(emitFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileName: "assets/icons/logo.png" })
    );
  });

  it("leaves CSS with no chrome:// or resource:// URLs unchanged", () => {
    const resolver = makeResolverStub({});
    const plugin = createChromeUrlRewriter(resolver);
    const css = ".foo { color: red; }";
    const result = postcss([plugin]).process(css, { from: CSS_FILE }).css;
    expect(result).toBe(css);
  });
});
