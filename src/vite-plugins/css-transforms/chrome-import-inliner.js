// @ts-check
// Handles @import url(chrome://...) rules in CSS files.
//
// Two modes:
//   inlineChromeAtImports  — reads and inlines content (used by CSS-in-JS pipeline, where
//                            the CSS ends up in a js `css` tagged template and can't @import)
//   emitAndRewriteChromeAtImports — emits referenced CSS as dist assets and rewrites the
//                            @import URL to a relative path (used for standalone CSS files,
//                            mirroring what the Rust tool did via its dependency graph)

import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";

/**
 * Inline mode: recursively reads and inlines chrome:// `@import` content.
 * Used when CSS is being embedded in a JS `css` tagged template (Shadow DOM can't `@import`).
 *
 * @param {string} css
 * @param {string} fromPath
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {Set<string>} [seen]
 * @returns {{ code: string, watchFiles: string[] }}
 */
export function inlineChromeAtImports(
  css,
  fromPath,
  resolver,
  seen = new Set([fromPath])
) {
  const root = postcss.parse(css, { from: fromPath });
  const watchFiles = [];

  const toProcess = [];
  root.walkAtRules("import", (atRule) => {
    const url = extractImportUrl(atRule.params);
    if (url && resolver.isInternalUrl(url)) {
      toProcess.push({ atRule, url });
    }
  });

  if (toProcess.length === 0) {
    return { code: css, watchFiles };
  }

  for (const { atRule, url } of toProcess) {
    const resolvedPath = resolver.resolveUrl(url);
    if (!resolvedPath) {
      throw new Error(
        `chrome-resolver: no mapping for ${url} imported from ${fromPath}`
      );
    }
    if (seen.has(resolvedPath)) {
      continue;
    }

    seen.add(resolvedPath);
    watchFiles.push(resolvedPath);

    const content = fs.readFileSync(resolvedPath, "utf8");
    // Share `seen` (already mutated above) — no copy needed since we added before recursing.
    const { code: inlinedCode, watchFiles: childWatch } = inlineChromeAtImports(
      content,
      resolvedPath,
      resolver,
      seen
    );
    watchFiles.push(...childWatch);

    atRule.replaceWith(
      ...postcss.parse(inlinedCode, { from: resolvedPath }).nodes
    );
  }

  return { code: root.toString(), watchFiles };
}

/**
 * Emit mode: resolves chrome:// `@import`s, applies transforms, emits the referenced CSS file
 * as a dist asset, and rewrites the `@import` URL to a relative path.
 * Used for standalone CSS files (global stylesheets), matching Rust's dependency-graph behaviour.
 *
 * @param {string} css
 * @param {string} fromPath - absolute source path of the current CSS file
 * @param {string} firefoxRoot
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {(opts: { type: 'asset', fileName: string, source: string }) => void} emitFile
 * @param {import('postcss').Processor} processor - for transforming dependency CSS
 * @param {Set<string>} [seen]
 * @returns {string}
 */
export function emitAndRewriteChromeAtImports(
  css,
  fromPath,
  firefoxRoot,
  resolver,
  emitFile,
  processor,
  seen = new Set([fromPath])
) {
  const root = postcss.parse(css, { from: fromPath });

  const toProcess = [];
  root.walkAtRules("import", (atRule) => {
    const url = extractImportUrl(atRule.params);
    if (url && resolver.isInternalUrl(url)) {
      toProcess.push({ atRule, url });
    }
  });

  if (toProcess.length === 0) {
    return css;
  }

  for (const { atRule, url } of toProcess) {
    const resolvedPath = resolver.resolveUrl(url);
    if (!resolvedPath) {
      throw new Error(
        `chrome-resolver: no mapping for ${url} imported from ${fromPath}`
      );
    }
    if (seen.has(resolvedPath)) {
      continue;
    }
    seen.add(resolvedPath);

    // Recursively process the referenced CSS (it may itself have chrome:// @imports / url()s).
    // Share `seen` (already mutated above) — no copy needed since we added before recursing.
    const content = fs.readFileSync(resolvedPath, "utf8");
    const rewritten = emitAndRewriteChromeAtImports(
      content,
      resolvedPath,
      firefoxRoot,
      resolver,
      emitFile,
      processor,
      seen
    );
    const processed = processor.process(rewritten, { from: resolvedPath }).css;

    // Emit at assets/{path-relative-to-firefoxRoot}, mirroring the source structure
    const depRel = path.relative(firefoxRoot, resolvedPath).replace(/\\/g, "/");
    emitFile({
      type: "asset",
      fileName: `assets/${depRel}`,
      source: processed,
    });

    // Rewrite @import to a relative path between the two output locations.
    // Source-relative == output-relative because both files sit under the same firefoxRoot
    // prefix that maps to assets/ — the prefix cancels in path.relative().
    const relPath =
      "./" +
      path.relative(path.dirname(fromPath), resolvedPath).replace(/\\/g, "/");
    atRule.params = `"${relPath}"`;
  }

  return root.toString();
}

/**
 * Extracts the URL string from `@import` params.
 * Handles: url("..."), url('...'), url(...), "...", '...'
 * @param {string} params
 * @returns {string | null}
 */
function extractImportUrl(params) {
  const trimmed = params.trim();
  if (trimmed.startsWith("url(")) {
    const closeIdx = trimmed.indexOf(")");
    if (closeIdx === -1) {
      return null;
    }
    const inner = trimmed.slice(4, closeIdx).trim();
    return inner.replace(/^['"]|['"]$/g, "") || null;
  }
  if (trimmed.startsWith('"')) {
    const closeIdx = trimmed.indexOf('"', 1);
    return closeIdx !== -1 ? trimmed.slice(1, closeIdx) : null;
  }
  if (trimmed.startsWith("'")) {
    const closeIdx = trimmed.indexOf("'", 1);
    return closeIdx !== -1 ? trimmed.slice(1, closeIdx) : null;
  }
  return null;
}
