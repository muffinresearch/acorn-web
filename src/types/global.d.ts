// Ambient declarations for Firefox-runtime globals that Storybook's preview
// environment stubs out (see .storybook/preview.js and fluent-utils.mjs).
// These don't exist in lib.dom.d.ts because they're privileged Gecko APIs,
// not standard web platform APIs.

import type { DOMLocalization } from "@fluent/dom";

export {};

declare global {
  interface Document {
    l10n?: DOMLocalization;
  }

  interface Window {
    ChromeUtils?: {
      importESModule: (...args: any[]) => any;
      defineESModuleGetters: (...args: any[]) => void;
    };
    MozXULElement?: {
      insertFTLIfNeeded: (...args: any[]) => void;
    };
    RPMSetPref?: (...args: any[]) => void;
    RPMGetFormatURLPref?: (...args: any[]) => string | void;
  }
}
