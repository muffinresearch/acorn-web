// @ts-check
// Injects FTL content from Firefox locale files into story `parameters.fluent` strings.
// In Firefox, all FTL files are loaded globally. In Storybook, only the story-level
// `fluent` parameter is loaded — so internal l10n-ids used by a component but not
// listed in the story file would go missing. This transform finds the component's FTL
// file (e.g. mozBadge.ftl for moz-badge) and appends its content to `fluent`.

import fs from "node:fs";
import path from "node:path";

const FTL_DIR = "toolkit/locales/en-US/toolkit/global";

/**
 * Converts a kebab-case component name to a camelCase FTL filename.
 * e.g. "moz-badge" → "mozBadge.ftl", "moz-message-bar" → "mozMessageBar.ftl"
 * @param {string} componentName
 * @returns {string}
 */
function componentToFtlName(componentName) {
  const parts = componentName.split("-");
  const camel =
    parts[0] +
    parts
      .slice(1)
      .map((p) => p[0].toUpperCase() + p.slice(1))
      .join("");
  return camel + ".ftl";
}

/**
 * @param {string} code
 * @param {string} id - absolute path of the stories JS file
 * @param {string} firefoxRoot
 * @returns {string}
 */
export function injectStoriesFtl(code, id, firefoxRoot) {
  if (!id.includes(".stories.")) {
    return code;
  }
  if (!code.includes("fluent:")) {
    return code;
  }

  // Extract component name from the file path (e.g. .../moz-badge/moz-badge.stories.mjs)
  const basename = path.basename(id);
  const componentMatch = basename.match(/^(moz-[a-z0-9-]+)\.stories\./);
  if (!componentMatch) {
    return code;
  }

  const componentName = componentMatch[1];
  const ftlName = componentToFtlName(componentName);

  // Search for the FTL file
  const ftlPath = path.join(firefoxRoot, FTL_DIR, ftlName);
  const ftlContent = fs.existsSync(ftlPath)
    ? fs.readFileSync(ftlPath, "utf8").trim()
    : null;

  if (!ftlContent) {
    return code;
  }

  // Match `fluent:` only at the start of a line (after optional whitespace) to avoid
  // false-positives against string literals or comments containing those characters.
  const fluentRe = /^(\s*fluent:\s*`)([\s\S]*?)(`)/m;
  const match = code.match(fluentRe);
  if (!match) {
    return code;
  }

  const existingContent = match[2];
  // Only append lines not already present
  const existingLines = new Set(
    existingContent
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
  );
  const newLines = ftlContent
    .split("\n")
    .filter((l) => !existingLines.has(l.trim()))
    .join("\n");

  if (!newLines.trim()) {
    return code;
  }

  return code.replace(fluentRe, `$1$2\n${newLines}\n$3`);
}
