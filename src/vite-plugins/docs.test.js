// @ts-check
// Port of the #[cfg(test)] module in src/transform/markdown.rs, removed in fe840c1
// along with the rest of the Rust pipeline. docs.js is the current equivalent that
// converts .stories.md files into Storybook MDX.

import { describe, expect, it } from "vitest";
import {
  replaceStoryBlocks,
  titleForComponentReadme,
  titleForGlobalDoc,
  transformStoriesMd,
} from "./docs.js";
import { makeResolverStub } from "./test-helpers.js";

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

  it("strips indentation from an indented story block", () => {
    const input =
      "      <td>\n        ```html story\n          <h1>Hello</h1>\n        ```\n      </td>\n";
    const result = replaceStoryBlocks(input);
    expect(result).toContain("<h1>Hello</h1>");
    expect(result).not.toContain("```html story");
  });
});

describe("transformStoriesMd", () => {
  it("replaces chrome:// icon URLs using the resolver", () => {
    const resolver = makeResolverStub({
      "chrome://global/skin/icons/more.svg":
        "/fake/firefox/toolkit/skin/icons/more.svg",
    });
    const content = `<moz-button iconsrc="chrome://global/skin/icons/more.svg"></moz-button>`;
    const result = transformStoriesMd(content, "Test/Page", resolver, "");
    expect(result).toContain('iconsrc="/assets/icons/more.svg"');
    expect(result).not.toContain("chrome://");
  });

  it("prepends an MDX Meta header with the given title", () => {
    const result = transformStoriesMd("# Hello", "Docs/My Page", null, "");
    expect(result.startsWith("import { Meta }")).toBe(true);
    expect(result).toContain('<Meta title="Docs/My Page" />');
    expect(result).toContain("# Hello");
  });
});
