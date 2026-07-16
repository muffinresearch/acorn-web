// @ts-check
// Vite plugin: orchestrates all JS transforms for Firefox source files.
// Sub-transforms run in order; img-to-acorn-icon runs before icon-template-import
// so img tags are intact when parse5 processes them.

import { createChromeMapResolver } from "./chrome-map-parser.js";
import { makeDeduplicatedEmitFile } from "./utils.js";
import { inlineCss } from "./js-transforms/css-inline.js";
import {
  transformImgToAcornIcon,
  ACORN_ICON_VIRTUAL,
} from "./js-transforms/img-to-acorn-icon.js";
import { transformIconTemplateImports } from "./js-transforms/icon-template-import.js";
import {
  guardCustomElements,
  removeMozXulStatements,
  guardDocumentL10n,
  guardPrivilegedGlobalAccess,
} from "./js-transforms/guards.js";
import { inlineCssIconProps } from "./js-transforms/inline-css-icon-props.js";
import { rewriteRemainingChromeUrls } from "./js-transforms/rewrite-chrome-urls.js";
import { injectStoriesFtl } from "./js-transforms/stories-ftl-inject.js";

const ACORN_ICON_SRC = `
class AcornIcon extends HTMLElement {
  static observedAttributes = ["src", "width", "height"];

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = \`<style>
      :host {
        display: inline-block;
        width: var(--acorn-icon-size, 16px);
        height: var(--acorn-icon-size, 16px);
        background-color: currentColor;
        -webkit-mask: var(--acorn-icon-src) no-repeat center / contain;
        mask: var(--acorn-icon-src) no-repeat center / contain;
      }
    </style>\`;
  }

  attributeChangedCallback(name, _oldVal, newVal) {
    if (name === "src") {
      this.style.setProperty("--acorn-icon-src", \`url("\${newVal}")\`);
    } else if (name === "width" || name === "height") {
      const size = newVal?.endsWith("px") ? newVal : newVal + "px";
      this.style.setProperty("--acorn-icon-size", size);
    }
  }

  connectedCallback() {
    // Set background-color as inline style so it beats any external .icon class rule
    // that defaults background-color to transparent (e.g. MozBoxBase's .icon CSS).
    if (!this.style.backgroundColor) {
      this.style.backgroundColor = "currentColor";
    }
    const src = this.getAttribute("src");
    if (src) {
      this.style.setProperty("--acorn-icon-src", \`url("\${src}")\`);
    }
    const w = this.getAttribute("width") || this.getAttribute("height");
    if (w) {
      const size = w.endsWith("px") ? w : w + "px";
      this.style.setProperty("--acorn-icon-size", size);
    }
  }
}

if (!customElements.get("acorn-icon")) {
  customElements.define("acorn-icon", AcornIcon);
}
`.trim();

/**
 * @param {{ firefoxRoot: string, chromeMapPath: string, mozPrefs?: Record<string, boolean> }} options
 * @returns {import('vite').Plugin}
 */
export default function jsTransform({
  firefoxRoot,
  chromeMapPath,
  mozPrefs = {},
}) {
  /** @type {import('./chrome-map-parser.js').ChromeMapResolver | null} */
  let resolver = null;

  // Plugin-level deduplication map — shared across all transform() calls in a build
  // so the same icon/CSS asset is only emitted once regardless of how many components
  // reference it. Cleared in buildStart so watch-mode rebuilds start fresh.
  const emittedAssets = new Map();

  return {
    name: "firefox-js-transform",

    async buildStart() {
      resolver = createChromeMapResolver(firefoxRoot, chromeMapPath);
      emittedAssets.clear();
    },

    resolveId(id) {
      if (id === ACORN_ICON_VIRTUAL) {
        return "\0" + ACORN_ICON_VIRTUAL;
      }
    },

    load(id) {
      if (id === "\0" + ACORN_ICON_VIRTUAL) {
        return ACORN_ICON_SRC;
      }
    },

    transform(code, id) {
      if (!id.match(/\.[mc]?js(\?|$)/)) {
        return null;
      }
      if (!resolver) {
        return null;
      }

      const emitFile = makeDeduplicatedEmitFile(
        this.emitFile.bind(this),
        emittedAssets
      );

      let result = code;

      // panel-list is a globally registered element in Firefox but needs an explicit
      // import outside it. Inject a side-effect import into any component that queries
      // for it by localName at runtime.
      if (
        result.includes('.localName == "panel-list"') &&
        !id.includes("panel-list/panel-list")
      ) {
        result = 'import "../panel-list/panel-list.mjs";\n' + result;
      }

      result = injectStoriesFtl(result, id, firefoxRoot);
      result = inlineCss(result, id, resolver, emitFile, mozPrefs);
      result = transformImgToAcornIcon(result);
      result = transformIconTemplateImports(
        result,
        id,
        resolver,
        emitFile,
        mozPrefs
      );
      result = guardCustomElements(result);
      result = removeMozXulStatements(result);
      result = guardDocumentL10n(result);
      result = guardPrivilegedGlobalAccess(result);
      result = inlineCssIconProps(result);
      result = rewriteRemainingChromeUrls(
        result,
        id,
        resolver,
        emitFile,
        firefoxRoot,
        mozPrefs
      );

      return result === code ? null : { code: result, map: null };
    },
  };
}
