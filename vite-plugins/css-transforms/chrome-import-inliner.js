// @ts-check
// Inlines @import url(chrome://...) rules in CSS files.
// Vite's CSS @import resolver doesn't call our resolveId hook, so we handle it here.

import fs from 'node:fs';
import postcss from 'postcss';

/**
 * Recursively inlines chrome:// @import rules in a CSS string.
 * Uses PostCSS to parse @import rules and fs.readFileSync to load files.
 *
 * @param {string} css
 * @param {string} fromPath - absolute filesystem path of the current CSS file
 * @param {import('../chrome-map-parser.js').ChromeMapResolver} resolver
 * @param {Set<string>} seen - prevents infinite loops from circular @imports
 * @returns {{ code: string, watchFiles: string[] }}
 */
export function inlineChromeAtImports(css, fromPath, resolver, seen = new Set([fromPath])) {
  const root = postcss.parse(css, { from: fromPath });
  const watchFiles = [];

  // Collect first — don't mutate during walkAtRules to avoid re-walking inlined nodes
  const toReplace = [];
  root.walkAtRules('import', atRule => {
    const url = extractImportUrl(atRule.params);
    if (url && resolver.isInternalUrl(url)) toReplace.push({ atRule, url });
  });

  if (toReplace.length === 0) return { code: css, watchFiles };

  for (const { atRule, url } of toReplace) {
    const resolvedPath = resolver.resolveUrl(url);
    if (!resolvedPath) throw new Error(`chrome-resolver: no mapping for ${url} imported from ${fromPath}`);
    if (seen.has(resolvedPath)) continue;

    seen.add(resolvedPath);
    watchFiles.push(resolvedPath);

    const content = fs.readFileSync(resolvedPath, 'utf8');
    const { code: inlinedCode, watchFiles: childWatchFiles } = inlineChromeAtImports(
      content, resolvedPath, resolver, new Set(seen)
    );
    watchFiles.push(...childWatchFiles);

    const inlinedRoot = postcss.parse(inlinedCode, { from: resolvedPath });
    atRule.replaceWith(...inlinedRoot.nodes);
  }

  return { code: root.toString(), watchFiles };
}

/**
 * Extracts the URL string from @import params.
 * Handles: url("..."), url('...'), url(...), "...", '...'
 * @param {string} params
 * @returns {string | null}
 */
function extractImportUrl(params) {
  const trimmed = params.trim();
  if (trimmed.startsWith('url(')) {
    const closeIdx = trimmed.indexOf(')');
    if (closeIdx === -1) return null;
    const inner = trimmed.slice(4, closeIdx).trim();
    return inner.replace(/^['"]|['"]$/g, '') || null;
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
