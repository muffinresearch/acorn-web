// @ts-check
// Vite plugin: converts README.stories.md files from Firefox component directories
// into Storybook-compatible MDX files, emitted to dist/.
//
// Ports the logic from src/transform/markdown.rs and src/pipeline/docs.rs.

import path from "node:path";
import fs from "node:fs";
import { glob } from "glob";

const FTL_DIR = "toolkit/locales/en-US/toolkit/global";

/**
 * Loads and concatenates all moz*.ftl files from the Firefox locale directory.
 * This covers every internal data-l10n-id used by moz-* components.
 * @param {string} firefoxRoot
 * @returns {string}
 */
function loadAllMozFtl(firefoxRoot) {
  const dir = path.join(firefoxRoot, FTL_DIR);
  if (!fs.existsSync(dir)) {
    return "";
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("moz") && f.endsWith(".ftl"));
  return files
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8").trim())
    .join("\n\n");
}

/**
 * Converts a kebab-case component folder name to a Storybook title.
 * "moz-button" → "UI Widgets/Button/README"
 * "moz-box-group" → "UI Widgets/Box Group/README"
 * @param {string} componentFolder
 * @returns {string}
 */
export function titleForComponentReadme(componentFolder) {
  const stripped = componentFolder.replace(/^moz-/, "");
  const words = stripped
    .split("-")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1));
  return `UI Widgets/${words.join(" ")}/README`;
}

/**
 * Converts a global doc filename to a Storybook title.
 * "README.lit-guide.stories.md" → "Docs/Lit Guide"
 * @param {string} filename
 * @returns {string}
 */
export function titleForGlobalDoc(filename) {
  const name = filename.replace(/^README\./, "").replace(/\.stories\.md$/, "");
  const words = name
    .split(/[-_.]/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1));
  return `Docs/${words.join(" ")}`;
}

/**
 * Replaces ```html story and ```js story fenced blocks with their raw inner content.
 * Also rewrites HTML-only attributes (class, for) to their JSX equivalents so React
 * doesn't warn when rendering the unwrapped blocks as JSX in MDX.
 * @param {string} content
 * @returns {string}
 */
export function replaceStoryBlocks(content) {
  const lines = content.split("\n");
  const result = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (
      trimmed.startsWith("```html story") ||
      trimmed.startsWith("```js story")
    ) {
      const fenceIndent = line.length - trimmed.length;
      i++;
      const inner = [];
      while (i < lines.length) {
        const innerLine = lines[i];
        if (innerLine.trim() === "```") {
          i++;
          break;
        }
        inner.push(innerLine);
        i++;
      }
      // Strip common leading whitespace
      const minIndent = inner
        .filter((l) => l.trim().length > 0)
        .reduce((min, l) => {
          const indent = l.length - l.trimStart().length;
          return Math.min(min, indent);
        }, Infinity);
      const strip = Math.max(isFinite(minIndent) ? minIndent : 0, fenceIndent);
      // Wrap in a canvas-background div so components render against the expected
      // Firefox in-content page background rather than Storybook's white docs page.
      result.push(
        '<div style={{ background: "var(--background-color-canvas)", padding: "16px", borderRadius: "4px", marginBlock: "16px" }}>'
      );
      for (const innerLine of inner) {
        if (innerLine.trim().length === 0) {
          result.push("");
        } else {
          // Rewrite HTML attributes to JSX equivalents for the unwrapped live blocks.
          // class="..." → className="..." and for="..." → htmlFor="..."
          let out = innerLine.slice(Math.min(strip, innerLine.length));
          out = out.replace(/\bclass=/g, "className=");
          out = out.replace(/\bfor=/g, "htmlFor=");
          result.push(out);
        }
      }
      result.push("</div>");
    } else {
      result.push(line);
      i++;
    }
  }
  return result.join("\n");
}

/**
 * Transforms a .stories.md file to MDX format.
 * @param {string} content
 * @param {string} title
 * @param {import('./chrome-map-parser.js').ChromeMapResolver | null} resolver
 * @param {string} ftlContent  - All moz*.ftl content to inject into Meta parameters
 * @returns {string}
 */
export function transformStoriesMd(content, title, resolver, ftlContent) {
  // Step 1: Replace chrome:// URLs using the resolver
  if (resolver) {
    content = content.replace(/chrome:\/\/[^\s"'`)>]+/g, (url) => {
      try {
        const fsPath = resolver.resolveUrl(url);
        if (fsPath) {
          const basename = path.basename(fsPath);
          // Icons from global skin go to assets/icons/
          if (url.includes("/skin/icons/") || fsPath.endsWith(".svg")) {
            return `/assets/icons/${basename}`;
          }
        }
      } catch {
        // unresolvable, leave as-is
      }
      return url;
    });
  }

  // Step 2: Replace story blocks with raw JSX
  content = replaceStoryBlocks(content);

  // Step 3: Prepend MDX header with fluent parameter to preload FTL strings.
  // Escape for template literal injection: backslashes first, then backticks and ${.
  const escapedFtl = ftlContent
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
  const fluentParam = ftlContent
    ? ` parameters={{ fluent: \`${escapedFtl}\` }}`
    : "";
  const header = `import { Meta } from "@storybook/addon-docs/blocks";\n\n<Meta title="${title}"${fluentParam} />\n\n`;
  return header + content;
}

/**
 * @param {{
 *   firefoxRoot: string,
 *   componentGlobs: string[],
 *   docGlobs?: string[],
 *   chromeMapPath?: string,
 * }} opts
 * @returns {import('vite').Plugin}
 */
export default function docs({
  firefoxRoot,
  componentGlobs,
  docGlobs = [],
  chromeMapPath,
}) {
  /** @type {import('./chrome-map-parser.js').ChromeMapResolver | null} */
  let resolver = null;
  let ftlContent = "";

  return {
    name: "firefox-docs",

    async buildStart() {
      if (chromeMapPath) {
        const { createChromeMapResolver } =
          await import("./chrome-map-parser.js");
        resolver = createChromeMapResolver(firefoxRoot, chromeMapPath);
      }
      ftlContent = loadAllMozFtl(firefoxRoot);
    },

    async generateBundle() {
      // Component-level README.stories.md files
      for (const pattern of componentGlobs) {
        // Replace the file glob with README.stories.md pattern
        // e.g. "toolkit/content/widgets/moz-*/moz-*.mjs" → "toolkit/content/widgets/moz-*/README.stories.md"
        const baseDir = pattern.split("*")[0]; // e.g. "toolkit/content/widgets/"
        const readmePattern = baseDir + "*/README.stories.md";
        const files = await glob(readmePattern, {
          cwd: firefoxRoot,
          absolute: true,
        });

        for (const file of files) {
          const componentFolder = path.basename(path.dirname(file));
          if (!componentFolder.startsWith("moz-")) {
            continue;
          }
          const title = titleForComponentReadme(componentFolder);
          const content = fs.readFileSync(file, "utf8");
          const mdx = transformStoriesMd(content, title, resolver, ftlContent);
          this.emitFile({
            type: "asset",
            fileName: `components/${componentFolder}/README.mdx`,
            source: mdx,
          });
        }
      }

      // Global docs (browser/components/storybook/docs/*.stories.md)
      for (const pattern of docGlobs) {
        const files = await glob(pattern, { cwd: firefoxRoot, absolute: true });
        for (const file of files) {
          const filename = path.basename(file);
          const title = titleForGlobalDoc(filename);
          const content = fs.readFileSync(file, "utf8");
          // Global docs don't render moz-* components so no FTL needed
          const mdx = transformStoriesMd(content, title, resolver, "");
          const outName = filename.replace(".stories.md", ".mdx");
          this.emitFile({
            type: "asset",
            fileName: `docs/${outName}`,
            source: mdx,
          });
        }
      }
    },
  };
}
