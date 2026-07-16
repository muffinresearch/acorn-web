// @ts-check
// Vite plugin: resolves chrome:// and resource:// URLs to filesystem paths using chrome-map.json.
// Port of src/utils/chrome_map_resolver.rs + src/utils/path_finder.rs.

import {
  createChromeMapResolver,
  noMappingMessage,
} from "./chrome-map-parser.js";

// These resource:// paths reference privileged XPCOM/Gecko modules that only exist
// in the Firefox runtime and cannot be resolved or bundled.
const UNRESOLVABLE_PREFIXES = ["resource://gre/modules/"];

/**
 * @param {{ firefoxRoot: string, chromeMapPath: string }} options
 * @returns {import('vite').Plugin}
 */
export default function chromeResolver({ firefoxRoot, chromeMapPath }) {
  const resolver = createChromeMapResolver(firefoxRoot, chromeMapPath);

  return {
    name: "firefox-chrome-resolver",
    enforce: "pre",

    /**
     * @param {string} id
     * @returns {string | false | null | { id: string, external: boolean }}
     */
    resolveId(id, importer) {
      // vendor/lit.all.mjs is the Firefox-bundled Lit — map to external 'lit.all.mjs'
      // so Storybook's viteFinal alias ('lit.all.mjs' → dist/dependencies/lit.all.mjs) handles it
      if (id.endsWith("vendor/lit.all.mjs") || id === "lit.all.mjs") {
        return { id: "lit.all.mjs", external: true };
      }

      if (!resolver.isInternalUrl(id)) {
        return null;
      }

      // Mark unresolvable XPCom URLs as external so Rollup skips them
      if (UNRESOLVABLE_PREFIXES.some((p) => id.startsWith(p))) {
        return false;
      }

      const resolved = resolver.resolveUrl(id);
      if (resolved) {
        return resolved;
      }

      const context = importer ? `imported from ${importer}` : "";
      this.error(noMappingMessage(id, context));
    },
  };
}

// Export the resolver factory so sibling plugins can share the same instance
export { createChromeMapResolver };
