// @ts-check
// Port of the #[cfg(test)] module in src/utils/url.rs (is_external_url /
// is_unresolvable_firefox_url) plus the URL-resolution behaviour of the removed
// src/utils/chrome_map_resolver.rs, both removed in fe840c1. `isInternalUrl` and
// `resolveUrl` on the resolver returned by createChromeMapResolver are the current
// equivalent of that classification + resolution logic. fs.readFileSync is stubbed
// rather than backed by a real fixture file, matching the pure, disk-free Rust tests.

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChromeMapResolver } from "./chrome-map-parser.js";

const FIREFOX_ROOT = "/fake/firefox";
const CHROME_MAP_PATH = "/fake/firefox/obj-x86_64/chrome-map.json";

afterEach(() => {
  vi.restoreAllMocks();
});

function resolverWithMap(raw) {
  vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify(raw));
  return createChromeMapResolver(FIREFOX_ROOT, CHROME_MAP_PATH);
}

describe("isInternalUrl", () => {
  it("is true for chrome:// and resource:// URLs", () => {
    const resolver = resolverWithMap([{}, {}, {}]);
    expect(resolver.isInternalUrl("chrome://global/skin/foo.css")).toBe(true);
    expect(
      resolver.isInternalUrl("resource://gre/modules/AppConstants.sys.mjs")
    ).toBe(true);
  });

  it("is false for external or relative URLs", () => {
    const resolver = resolverWithMap([{}, {}, {}]);
    expect(resolver.isInternalUrl("https://example.com")).toBe(false);
    expect(resolver.isInternalUrl("http://example.com")).toBe(false);
    expect(resolver.isInternalUrl("data:image/png;base64,abc")).toBe(false);
    expect(resolver.isInternalUrl("//cdn.example.com/foo.js")).toBe(false);
    expect(resolver.isInternalUrl("./relative.mjs")).toBe(false);
  });
});

describe("resolveUrl", () => {
  it("resolves a URL via longest-prefix match through the source map", () => {
    const resolver = resolverWithMap([
      { "chrome://global/skin/": ["chrome/toolkit/skin/classic/global"] },
      {},
      {
        "chrome/toolkit/skin/classic/global/icon.svg": [
          "toolkit/themes/shared/icon.svg",
        ],
      },
    ]);
    expect(resolver.resolveUrl("chrome://global/skin/icon.svg")).toBe(
      path.join(FIREFOX_ROOT, "toolkit/themes/shared/icon.svg")
    );
  });

  it("follows an alias chain before resolving", () => {
    const resolver = resolverWithMap([
      { "chrome://global/skin/": ["chrome/toolkit/skin/classic/global"] },
      { "chrome://global-one/skin/icon.svg": "chrome://global/skin/icon.svg" },
      {
        "chrome/toolkit/skin/classic/global/icon.svg": [
          "toolkit/themes/shared/icon.svg",
        ],
      },
    ]);
    expect(resolver.resolveUrl("chrome://global-one/skin/icon.svg")).toBe(
      path.join(FIREFOX_ROOT, "toolkit/themes/shared/icon.svg")
    );
  });

  it("falls back to dist/bin/ for resource://gre/ URLs with no explicit prefix", () => {
    const resolver = resolverWithMap([
      {},
      {},
      { "dist/bin/browser/foo.mjs": ["browser/actors/foo.mjs"] },
    ]);
    expect(resolver.resolveUrl("resource://gre/browser/foo.mjs")).toBe(
      path.join(FIREFOX_ROOT, "browser/actors/foo.mjs")
    );
  });

  it("returns null for an unmapped URL", () => {
    const resolver = resolverWithMap([{}, {}, {}]);
    expect(resolver.resolveUrl("chrome://unknown/skin/missing.svg")).toBeNull();
  });

  it("resolves a file under a wildcard-registered directory", () => {
    // jar.mn flat-package directives register a whole directory rather than
    // individual files, appearing in chrome-map.json as a `*`-suffixed key on
    // both sides (e.g. profiles/assets/* -> content/assets/*).
    const resolver = resolverWithMap([
      {
        "chrome://browser/content/": [
          "dist/bin/browser/chrome/browser/content/browser",
        ],
      },
      {},
      {
        "dist/bin/browser/chrome/browser/content/browser/profiles/assets/*": [
          "browser/components/profiles/content/assets/*",
        ],
      },
    ]);
    expect(
      resolver.resolveUrl(
        "chrome://browser/content/profiles/assets/system-theme-background.svg"
      )
    ).toBe(
      path.join(
        FIREFOX_ROOT,
        "browser/components/profiles/content/assets/system-theme-background.svg"
      )
    );
  });
});
