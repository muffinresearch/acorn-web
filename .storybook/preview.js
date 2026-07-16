/// <reference types="vite/client" />
import { addons } from "storybook/preview-api";
import { insertFTLIfNeeded, connectFluent } from "./fluent-utils.mjs";
import {
  withPseudoLocalization,
  withFluentStrings,
} from "./addon-fluent/withPseudoLocalization.mjs";

connectFluent();

const applyColorScheme = (scheme) => {
  document.documentElement.style.colorScheme =
    !scheme || scheme === "auto" ? "" : scheme;
};

// Apply immediately from URL so the right scheme is set before any render —
// covers README pages where no story blocks exist and the decorator never fires.
const _urlGlobals = new URLSearchParams(location.search).get("globals") || "";
const _entry = _urlGlobals.split(";").find(p => p.startsWith("colorScheme:"));
if (_entry) {applyColorScheme(_entry.split(":")[1]);}

// Keep in sync when the toolbar toggle changes — also needed for README pages.
// "updateGlobals" is the event the preview receives from the manager on toolbar change.
addons.getChannel().on("updateGlobals", ({ globals }) => {
  if ("colorScheme" in globals) {applyColorScheme(globals.colorScheme);}
});

// Stub Firefox-only globals so components load outside the browser chrome.
// makeFirefoxStub() returns a proxy that is both callable and has properties —
// any unknown key returns another stub, so destructuring and chaining work.
// declareLazy is handled specially: it returns an object with all keys set to
// undefined so pref-gated features default to off outside Firefox.
const makeFirefoxStub = () => new Proxy(function() {}, {
  get(_, key) {
    if (key === 'declareLazy') {
      return (obj) => Object.fromEntries(Object.keys(obj).map(k => [k, undefined]));
    }
    return makeFirefoxStub();
  },
  apply: () => makeFirefoxStub(),
  construct: () => ({}),
});

window.ChromeUtils = {
  importESModule: makeFirefoxStub,
  defineESModuleGetters: () => {},
};

window.MozXULElement = {
  insertFTLIfNeeded,
};

// Used to set prefs in unprivileged contexts.
window.RPMSetPref = () => {
  /* NOOP */
};
window.RPMGetFormatURLPref = () => {
  /* NOOP */
};

const components = import.meta.glob('../dist/components/moz-*/moz-*.mjs');
Object.keys(components).forEach((path) => {
  if (!path.endsWith('.stories.mjs')) {
    components[path]();
  }
});

const withColorScheme = (StoryFn, context) => {
  // Synchronous so colorScheme is applied before StoryFn renders.
  applyColorScheme(context.globals.colorScheme);
  return StoryFn();
};

/** @type { import('@storybook/web-components-vite').Preview } */
const preview = {
  globalTypes: {
    colorScheme: {
      name: "Color scheme",
      description: "Force light or dark mode.",
      defaultValue: "auto",
      toolbar: {
        icon: "circlehollow",
        items: [
          { value: "auto", title: "Auto (OS)" },
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
      },
    },
    pseudoStrategy: {
      name: "Pseudo l10n strategy",
      description: "Provides text variants for testing different locales.",
      defaultValue: "default",
    },
    fluentStrings: {
      name: "Fluent string map for components",
      description: "Mapping of component to fluent strings.",
      defaultValue: {},
    },
  },
  parameters: {
    actions: { argTypesRegex: '^on[A-Z].*' },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/,
      },
    },
    docs: {
      extractComponentDescription: (component, { notes }) => {
        if (notes) {
          return typeof notes === 'string' ? notes : notes.markdown || notes.text;
        }
        return null;
      },
    },
  },
  decorators: [withColorScheme, withPseudoLocalization, withFluentStrings],
};

export default preview;
