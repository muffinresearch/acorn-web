// @ts-check
import { defineConfig } from "vite";
import path from "node:path";
import fs from "node:fs";
import { glob } from "glob";
import { buildInput } from "./src/vite-plugins/codegen.js";
import chromeResolver from "./src/vite-plugins/chrome-resolver.js";
import cssTransform from "./src/vite-plugins/css-transform.js";
import jsTransform from "./src/vite-plugins/js-transform.js";
import svgTransform from "./src/vite-plugins/svg-transform.js";
import codegen from "./src/vite-plugins/codegen.js";
import docs from "./src/vite-plugins/docs.js";

const firefoxRoot = process.env.FIREFOX_ROOT;
if (!firefoxRoot) {
  throw new Error("FIREFOX_ROOT env var is required");
}

const resolvedFirefoxRoot = path.resolve(firefoxRoot);
const resolvedChromeMap = resolveChromeMap(resolvedFirefoxRoot);

/**
 * Locates chrome-map.json for the Firefox build.
 * Preference order:
 *   1. CHROME_MAP_PATH env var (absolute or relative to firefoxRoot)
 *   2. Most recently modified obj-*\/chrome-map.json inside firefoxRoot
 *
 * @param {string} ffRoot - absolute Firefox source root
 * @returns {string} absolute path to chrome-map.json
 */
function resolveChromeMap(ffRoot) {
  const envPath = process.env.CHROME_MAP_PATH;
  if (envPath) {
    return path.resolve(ffRoot, envPath);
  }

  // Scan for objdir builds and pick the most recently modified one.
  const candidates = glob.sync("obj-*/chrome-map.json", {
    cwd: ffRoot,
    absolute: true,
  });
  if (candidates.length === 0) {
    throw new Error(
      "Could not find chrome-map.json under any obj-* directory in FIREFOX_ROOT.\n" +
        "Build Firefox first, or set CHROME_MAP_PATH to the path of chrome-map.json."
    );
  }

  // Sort by mtime descending; most recent build wins when multiple objdirs exist.
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const chosen = candidates[0];
  console.log(`[acorn-web] Using chrome-map: ${path.relative(ffRoot, chosen)}`);
  return chosen;
}

// Firefox preference values used to evaluate @media -moz-pref("pref.name") blocks in SVGs and CSS.
// Prefs absent from this map default to false (disabled branch kept, enabled branch dropped).
/** @type {Record<string, boolean>} */
const mozPrefs = {
  "browser.nova.enabled": true,
};

const componentGlobs = ["toolkit/content/widgets/moz-*/moz-*.mjs"];

const stylesheetGlobs = [
  "toolkit/themes/shared/design-system/*.css",
  "toolkit/themes/shared/in-content/common-shared.css",
];

// Resolve stylesheet file paths now (absolute).
// These are emitted directly as assets from the cssTransform plugin's buildStart
// rather than going through Rollup as module entries (CSS entry modules are emitted
// by Vite's internal CSS pipeline which bypasses the transform hook).
const stylesheets = (
  await Promise.all(
    stylesheetGlobs.map((p) =>
      glob(p, { cwd: resolvedFirefoxRoot, absolute: true })
    )
  )
).flat();

// Component JS files only — stylesheets are handled by the cssTransform plugin.
const input = await buildInput({ firefoxRoot, componentGlobs });

// Non-moz-* widget components that are runtime dependencies of extracted moz-* components.
// These aren't statically imported in Firefox source (they're global there), so they need
// to be added explicitly so Rollup can bundle them and our import-injection transform works.
const extraWidgets = ["toolkit/content/widgets/panel-list/panel-list.mjs"];
for (const rel of extraWidgets) {
  const absPath = path.join(resolvedFirefoxRoot, rel);
  if (fs.existsSync(absPath)) {
    const name =
      "components/" + rel.split("widgets/")[1].replace(/\.[mc]?js$/, "");
    input[name] = absPath;
  }
}

/**
 * Maps an absolute module path from the Firefox source tree to the output path
 * under dist/, mirroring what the Rust tool did:
 *   toolkit/content/widgets/moz-foo/bar.mjs  → components/moz-foo/bar.mjs
 *   anything else under the Firefox root      → dependencies/<basename>.mjs
 *   virtual modules (\0...)                   → dependencies/<name>.mjs
 *
 * @param {string | null | undefined} id
 * @returns {string}
 */
function distPath(id) {
  if (!id) {
    return "dependencies/[name].mjs";
  }

  // Virtual modules created by codegen (e.g. "\0virtual:acorn-icon.mjs")
  if (id.startsWith("\0")) {
    const name = id.replace(/^\0(virtual:)?/, "").replace(/\.mjs$/, "");
    return `dependencies/${name}.mjs`;
  }

  if (id.startsWith(resolvedFirefoxRoot)) {
    const rel = path.relative(resolvedFirefoxRoot, id);

    // Widget components: toolkit/content/widgets/{name}/{file} → components/{name}/{file}
    const widgetMatch = rel.match(/^toolkit\/content\/widgets\/([^/]+)\/(.+)$/);
    if (widgetMatch) {
      return `components/${widgetMatch[1]}/${widgetMatch[2]}`;
    }
  }

  return `dependencies/${path.basename(id)}`;
}

export default defineConfig({
  build: {
    outDir: "dist",
    minify: false,
    rollupOptions: {
      input,
      treeshake: false,
      preserveEntrySignatures: "allow-extension",
      output: {
        format: "es",
        preserveModules: true,
        preserveModulesRoot: resolvedFirefoxRoot,
        entryFileNames: (chunk) => distPath(chunk.facadeModuleId),
        assetFileNames: (asset) => {
          // Map stylesheet assets to assets/<path-relative-to-firefox-root>
          if (asset.originalFileName?.startsWith(resolvedFirefoxRoot)) {
            const rel = path.relative(
              resolvedFirefoxRoot,
              asset.originalFileName
            );
            return `assets/${rel}`;
          }
          return "assets/[name][extname]";
        },
      },
      external: ["@fluent/bundle", "@fluent/dom", "lit.all.mjs"],
      onwarn(warning, warn) {
        // Both css-transform and js-transform emit the same SVG icons — Rollup warns on
        // the second emission even though the content is identical. Suppress these.
        if (warning.message?.includes("overwrites a previously emitted file")) {
          return;
        }
        warn(warning);
      },
    },
  },
  css: { modules: false },
  plugins: [
    chromeResolver({
      firefoxRoot: resolvedFirefoxRoot,
      chromeMapPath: resolvedChromeMap,
    }),
    svgTransform({ mozPrefs }),
    cssTransform({
      firefoxRoot: resolvedFirefoxRoot,
      chromeMapPath: resolvedChromeMap,
      stylesheets,
      mozPrefs,
    }),
    jsTransform({
      firefoxRoot: resolvedFirefoxRoot,
      chromeMapPath: resolvedChromeMap,
      mozPrefs,
    }),
    codegen({ componentGlobs, firefoxRoot: resolvedFirefoxRoot }),
    docs({
      firefoxRoot: resolvedFirefoxRoot,
      chromeMapPath: resolvedChromeMap,
      componentGlobs,
      docGlobs: ["browser/components/storybook/docs/*.stories.md"],
    }),
  ],
});
