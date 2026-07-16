// @ts-check
import js from "@eslint/js";
import prettierConfig from "eslint-config-prettier";
import globals from "globals";

export default [
  {
    ignores: ["dist/", "storybook-static/", "src/types/"],
  },

  js.configs.recommended,

  // Disables ESLint stylistic rules that would conflict with Prettier's formatting —
  // this also turns off `curly`, so it must come before the override that re-enables it.
  prettierConfig,

  // Firefox enforces braces around every block; Prettier doesn't touch this.
  // A leading underscore marks a parameter as intentionally unused (e.g. destructured
  // for a shared options shape but not needed by this particular function).
  {
    rules: {
      curly: ["error", "all"],
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },

  // Build pipeline, tests, and Storybook's own Node-loaded config/registration files
  // (main.js and each addon's index.js/.cjs, which Storybook loads directly in Node).
  {
    files: [
      "src/**/*.js",
      "vite.build.js",
      ".storybook/main.js",
      ".storybook/addon-*/index.{js,cjs}",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.node,
    },
  },
  {
    // Registration files use CommonJS (require/module.exports) regardless of extension —
    // Storybook loads them outside Node's native ESM resolution.
    files: [".storybook/addon-*/index.{js,cjs}"],
    languageOptions: {
      sourceType: "commonjs",
    },
  },

  // Everything else under .storybook/ runs in the browser: the preview iframe and the
  // manager UI (panels/toolbar registered via storybook/manager-api).
  {
    files: [
      ".storybook/preview.js",
      ".storybook/*.mjs",
      ".storybook/addon-*/**/*.mjs",
      ".storybook/addon-*/**/*.jsx",
    ],
    ignores: [".storybook/addon-*/index.{js,cjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.browser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
  },
];
