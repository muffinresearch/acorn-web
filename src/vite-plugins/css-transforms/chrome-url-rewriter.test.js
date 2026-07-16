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

  it("leaves CSS with no chrome:// or resource:// URLs unchanged", () => {
    const resolver = makeResolverStub({});
    const plugin = createChromeUrlRewriter(resolver);
    const css = ".foo { color: red; }";
    const result = postcss([plugin]).process(css, { from: CSS_FILE }).css;
    expect(result).toBe(css);
  });
});
