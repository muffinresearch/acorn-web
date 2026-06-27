import { insertFTLIfNeeded, connectFluent } from "./fluent-utils.mjs";
import {
  withPseudoLocalization,
  withFluentStrings,
} from "./addon-fluent/withPseudoLocalization.mjs";

connectFluent();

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

/** @type { import('@storybook/web-components-vite').Preview } */
const preview = {
  globalTypes: {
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
  decorators: [withPseudoLocalization, withFluentStrings],
};

export default preview;