// @ts-check
// Port of src/transform/js.rs::test_import_rewrite and the
// is_unresolvable_firefox_url cases from src/utils/url.rs, both removed in fe840c1.
// chromeResolver's resolveId hook is the current equivalent of rewriting import URLs
// and marking privileged resource://gre/modules/ URLs as unresolvable. fs.readFileSync
// is stubbed rather than backed by a real fixture file, matching the pure, disk-free
// Rust tests.

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import chromeResolver from "./chrome-resolver.js";

const FIREFOX_ROOT = "/fake/firefox";
const CHROME_MAP_PATH = "/fake/firefox/obj-x86_64/chrome-map.json";

/** Rollup binds resolveId's `this` to a PluginContext; resolveId calls this.error(...)
 * on an unmapped internal URL, so tests must supply a stand-in rather than call
 * resolveId unbound. */
function makePluginContext() {
  return {
    error: vi.fn((message) => {
      throw new Error(message);
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

function pluginWithMap(raw) {
  vi.spyOn(fs, "readFileSync").mockReturnValue(JSON.stringify(raw));
  return chromeResolver({
    firefoxRoot: FIREFOX_ROOT,
    chromeMapPath: CHROME_MAP_PATH,
  });
}

/**
 * Vite's Plugin type declares hooks as `ObjectHook<fn>` (fn | { handler: fn }), since
 * a plugin can be configured either way — but chrome-resolver.js always defines resolveId
 * as a plain function. Cast that narrower, known-true shape once here instead of at every
 * call site.
 * @param {import('vite').Plugin} plugin
 * @param {{ error: (message: string) => void }} context
 * @param {string} id
 */
function callResolveId(plugin, context, id) {
  const resolveId = /** @type {(this: any, id: string) => any} */ (
    plugin.resolveId
  );
  return resolveId.call(context, id);
}

describe("chromeResolver.resolveId", () => {
  it("rewrites a chrome:// import to its resolved filesystem path", () => {
    const plugin = pluginWithMap([
      { "chrome://global/content/": ["content/global"] },
      {},
      { "content/global/lib.mjs": ["toolkit/content/lib.mjs"] },
    ]);
    const resolved = callResolveId(
      plugin,
      makePluginContext(),
      "chrome://global/content/lib.mjs"
    );
    expect(resolved).toBe(path.join(FIREFOX_ROOT, "toolkit/content/lib.mjs"));
  });

  it("marks resource://gre/modules/ URLs as external/unresolvable", () => {
    const plugin = pluginWithMap([{}, {}, {}]);
    const resolved = callResolveId(
      plugin,
      makePluginContext(),
      "resource://gre/modules/AppConstants.sys.mjs"
    );
    expect(resolved).toBe(false);
  });

  it("leaves external ids alone", () => {
    const plugin = pluginWithMap([{}, {}, {}]);
    expect(callResolveId(plugin, makePluginContext(), "lit")).toBeNull();
  });

  it("reports an error via the plugin context for an unmapped internal URL", () => {
    const plugin = pluginWithMap([{}, {}, {}]);
    const context = makePluginContext();
    expect(() =>
      callResolveId(plugin, context, "chrome://unknown/skin/missing.svg")
    ).toThrow(/no mapping for chrome:\/\/unknown\/skin\/missing\.svg/);
    expect(context.error).toHaveBeenCalled();
  });
});
