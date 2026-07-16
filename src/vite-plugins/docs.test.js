// @ts-check
// Port of the #[cfg(test)] module in src/transform/markdown.rs, removed in fe840c1
// along with the rest of the Rust pipeline. docs.js is the current equivalent that
// converts .stories.md files into Storybook MDX.

import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  replaceStoryBlocks,
  titleForComponentReadme,
  titleForGlobalDoc,
  transformStoriesMd,
} from "./docs.js";
import { makeResolverStub } from "./test-helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("titleForGlobalDoc", () => {
  it("converts a global doc filename into a Storybook title", () => {
    expect(titleForGlobalDoc("README.lit-guide.stories.md")).toBe(
      "Docs/Lit Guide"
    );
    expect(titleForGlobalDoc("README.other-widgets.stories.md")).toBe(
      "Docs/Other Widgets"
    );
    expect(titleForGlobalDoc("README.typography.stories.md")).toBe(
      "Docs/Typography"
    );
    expect(titleForGlobalDoc("README.xul-and-html.stories.md")).toBe(
      "Docs/Xul And Html"
    );
  });
});

describe("titleForComponentReadme", () => {
  it("converts a component folder name into a Storybook title", () => {
    expect(titleForComponentReadme("moz-button")).toBe(
      "UI Widgets/Button/README"
    );
    expect(titleForComponentReadme("moz-box-group")).toBe(
      "UI Widgets/Box Group/README"
    );
    expect(titleForComponentReadme("moz-button-group")).toBe(
      "UI Widgets/Button Group/README"
    );
  });
});

describe("replaceStoryBlocks", () => {
  it("replaces a ```html story fenced block with its raw inner content", () => {
    const input = `# Title

Some text.

\`\`\`html story
<moz-button label="Click me"></moz-button>
\`\`\`

More text.
`;
    const result = replaceStoryBlocks(input);
    expect(result).toContain('<moz-button label="Click me"></moz-button>');
    expect(result).not.toContain("```html story");
    expect(result).toContain("# Title");
    expect(result).toContain("More text.");
  });

  it("wraps the block in a sb-unstyled div", () => {
    // sb-unstyled is addon-docs' escape hatch that excludes a subtree from the
    // Docs page's typography theme — without it, slotted text inside the live
    // component picks up the docs prose font/size instead of what the
    // component itself would normally inherit (e.g. in the regular story canvas).
    const input =
      '```html story\n<moz-button label="Click me"></moz-button>\n```\n';
    const result = replaceStoryBlocks(input);
    expect(result).toContain('<div className="sb-unstyled"');
  });

  it("strips indentation from an indented story block", () => {
    const input =
      "      <td>\n        ```html story\n          <h1>Hello</h1>\n        ```\n      </td>\n";
    const result = replaceStoryBlocks(input);
    expect(result).toContain("<h1>Hello</h1>");
    expect(result).not.toContain("```html story");
  });

  it("rewrites class and for attributes to their JSX equivalents", () => {
    const input =
      '```html story\n<label class="foo" for="check">x</label>\n```\n';
    const result = replaceStoryBlocks(input);
    expect(result).toContain(
      '<label className="foo" htmlFor="check">x</label>'
    );
  });

  it("leaves real JSX style objects and event handlers untouched", () => {
    // Rendered as literal JSX, so these work exactly as authored — this is
    // the reason story blocks are rendered as JSX rather than raw HTML.
    const input =
      "```html story\n" +
      '<div style={{ width: "500px" }} onClickCapture={(e) => e.stopPropagation()}>x</div>' +
      "\n```\n";
    const result = replaceStoryBlocks(input);
    expect(result).toContain(
      '<div style={{ width: "500px" }} onClickCapture={(e) => e.stopPropagation()}>x</div>'
    );
  });

  it("routes moz-page-nav-button's view attribute through a ref instead of a JSX prop", () => {
    // moz-page-nav-button exposes `view` as a getter-only reflection of the
    // attribute of the same name. React's custom-element handling always tries
    // to assign matching JSX attributes as JS properties on mount, which throws
    // for getter-only properties — so this one known collision is set via a ref
    // callback + setAttribute instead, which never goes through that path.
    const input =
      '```html story\n<moz-page-nav-button view="view-one" iconSrc="a.svg">x</moz-page-nav-button>\n```\n';
    const result = replaceStoryBlocks(input);
    expect(result).not.toContain('view="view-one"');
    expect(result).toContain('iconSrc="a.svg"');
    expect(result).toContain(
      'ref={(el) => { if (el) { el.setAttribute("view", "view-one"); } }}'
    );
  });
});

describe("transformStoriesMd", () => {
  it("emits a referenced icon as a dist asset and rewrites its URL", () => {
    // The icon must actually be emitted, not just have its URL text rewritten —
    // demo icons referenced only from documentation aren't emitted by any other
    // component's build step, so an un-emitted rewrite 404s in the docs page.
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      '<svg><path fill="context-fill"/></svg>'
    );
    const resolver = makeResolverStub({
      "chrome://global/skin/icons/more.svg":
        "/fake/firefox/toolkit/skin/icons/more.svg",
    });
    const emitFile = vi.fn(() => "ref1");
    const content = `<moz-button iconsrc="chrome://global/skin/icons/more.svg"></moz-button>`;
    const result = transformStoriesMd(
      content,
      "Test/Page",
      resolver,
      "",
      emitFile
    );
    expect(result).toContain('iconsrc="/assets/icons/more.svg"');
    expect(result).not.toContain("chrome://");
    expect(emitFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileName: "assets/icons/more.svg" })
    );
  });

  it("leaves the chrome:// URL unresolved when there's no emitFile to emit the icon", () => {
    const resolver = makeResolverStub({
      "chrome://global/skin/icons/more.svg":
        "/fake/firefox/toolkit/skin/icons/more.svg",
    });
    const content = `<moz-button iconsrc="chrome://global/skin/icons/more.svg"></moz-button>`;
    const result = transformStoriesMd(content, "Test/Page", resolver, "");
    expect(result).toContain("chrome://global/skin/icons/more.svg");
  });

  it("prepends an MDX Meta header with the given title", () => {
    const result = transformStoriesMd("# Hello", "Docs/My Page", null, "");
    expect(result.startsWith("import { Meta }")).toBe(true);
    expect(result).toContain('<Meta title="Docs/My Page" />');
    expect(result).toContain("# Hello");
  });
});
