
import path from 'path';

/** @type { import('@storybook/web-components-vite').StorybookConfig } */
const config = {
  stories: [
    '../dist/components/**/*.stories.mjs',
    '../dist/components/**/*.mdx',
    '../dist/docs/**/*.mdx',
  ],
  addons: ['@storybook/addon-links', '@storybook/addon-docs', './addon-fluent/index.cjs'],
  framework: {
    name: '@storybook/web-components-vite',
    options: {},
  },
  viteFinal: (config) => {
    // Ensure Vite can handle your assets and styles
    config.assetsInclude = config.assetsInclude || [];
    config.assetsInclude.push('**/*.svg', '**/*.ftl');
    
    // Handle CSS imports
    config.css = config.css || {};
    config.css.modules = false;

    // Disable Vite's default small-asset base64-inlining (assetsInlineLimit: 4096) so
    // build-storybook emits the same real asset URLs as the npm run storybook dev server,
    // instead of inlining icon SVGs as data: URIs only in the static build.
    config.build = config.build || {};
    config.build.assetsInlineLimit = 0;
    
    config.resolve.alias = {
        ...config.resolve.alias,
        // Map to the npm lit package so Storybook and components share one Lit instance.
        // Two instances cause <!--?lit$...--> markers to appear as visible text.
        'lit.all.mjs': path.resolve(__dirname, 'lit-all-shim.mjs'),
    };

    // Force a single Lit instance across Storybook's own imports and component imports.
    // Without this, Vite can pre-bundle lit for entry-preview-docs.mjs separately from
    // the instance loaded by components, triggering the "Multiple versions of Lit" warning
    // specifically on docs pages (where entry-preview-docs.mjs is activated).
    config.resolve.dedupe = [
        ...(config.resolve.dedupe || []),
        'lit',
        'lit-element',
        'lit-html',
        '@lit/reactive-element',
    ];

    // @storybook/web-components imports from 'lit/directive-helpers.js' which is NOT in
    // the default pre-bundle. This causes Vite to serve it as a raw module that chains
    // to lit-html/development/lit-html.js — a second lit-html instance that triggers the
    // "Multiple versions of Lit" warning. Force pre-bundling the subpath so it shares
    // the same lit-html chunk as the pre-bundled 'lit' package.
    config.optimizeDeps = config.optimizeDeps || {};
    config.optimizeDeps.include = [
        ...(config.optimizeDeps.include || []),
        'lit/directive-helpers.js',
    ];

    return config;
  },
  staticDirs: [
    { from: '../dist/assets', to: '/assets' },
    { from: '../dist/dependencies', to: '/dependencies' },
  ],
};

export default config;