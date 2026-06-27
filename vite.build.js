// @ts-check
import { defineConfig } from 'vite';
import path from 'node:path';
import { buildInput } from './vite-plugins/codegen.js';
import chromeResolver from './vite-plugins/chrome-resolver.js';
import cssTransform from './vite-plugins/css-transform.js';
import jsTransform from './vite-plugins/js-transform.js';
import svgTransform from './vite-plugins/svg-transform.js';
import codegen from './vite-plugins/codegen.js';
import docs from './vite-plugins/docs.js';

const firefoxRoot = process.env.FIREFOX_ROOT;
const chromeMapPath = process.env.CHROME_MAP_PATH;

if (!firefoxRoot) throw new Error('FIREFOX_ROOT env var is required');
if (!chromeMapPath) throw new Error('CHROME_MAP_PATH env var is required');

const resolvedFirefoxRoot = path.resolve(firefoxRoot);
const resolvedChromeMap = path.resolve(firefoxRoot, chromeMapPath);

const componentGlobs = [
  'toolkit/content/widgets/moz-*/moz-*.mjs',
];

const stylesheetGlobs = [
  'toolkit/themes/shared/design-system/*.css',
  'toolkit/themes/shared/in-content/common-shared.css',
];

const input = await buildInput({ firefoxRoot, componentGlobs, stylesheetGlobs });

/**
 * Maps an absolute module path from the Firefox source tree to the output path
 * under dist/, mirroring what the Rust tool did:
 *   toolkit/content/widgets/moz-foo/bar.mjs  → components/moz-foo/bar.mjs
 *   anything else under the Firefox root      → dependencies/<basename>.mjs
 *   virtual modules (\0...)                   → dependencies/<name>.mjs
 *
 * @param {string | null | undefined} id
 * @returns {string}
 */
function distPath(id) {
  if (!id) return 'dependencies/[name].mjs';

  // Virtual modules created by codegen (e.g. "\0virtual:acorn-icon.mjs")
  if (id.startsWith('\0')) {
    const name = id.replace(/^\0(virtual:)?/, '').replace(/\.mjs$/, '');
    return `dependencies/${name}.mjs`;
  }

  if (id.startsWith(resolvedFirefoxRoot)) {
    const rel = path.relative(resolvedFirefoxRoot, id);

    // Widget components: toolkit/content/widgets/moz-foo/bar.mjs → components/moz-foo/bar.mjs
    const widgetMatch = rel.match(/^toolkit\/content\/widgets\/(moz-[^/]+)\/(.+)$/);
    if (widgetMatch) {
      return `components/${widgetMatch[1]}/${widgetMatch[2]}`;
    }

    // Fallthrough: any other Firefox source file → dependencies/
    return `dependencies/${path.basename(id)}`;
  }

  return `dependencies/${path.basename(id)}`;
}

export default defineConfig({
  build: {
    outDir: 'dist',
    minify: false,
    rollupOptions: {
      input,
      treeshake: false,
      preserveEntrySignatures: 'allow-extension',
      output: {
        format: 'es',
        preserveModules: true,
        preserveModulesRoot: resolvedFirefoxRoot,
        entryFileNames: (chunk) => distPath(chunk.facadeModuleId),
        assetFileNames: (asset) => {
          // Map stylesheet assets to assets/<path-relative-to-firefox-root>
          if (asset.originalFileName?.startsWith(resolvedFirefoxRoot)) {
            const rel = path.relative(resolvedFirefoxRoot, asset.originalFileName);
            return `assets/${rel}`;
          }
          return 'assets/[name][extname]';
        },
      },
      external: ['@fluent/bundle', '@fluent/dom', 'lit.all.mjs'],
    },
  },
  css: { modules: false },
  plugins: [
    chromeResolver({ firefoxRoot: resolvedFirefoxRoot, chromeMapPath: resolvedChromeMap }),
    svgTransform(),
    cssTransform({ firefoxRoot: resolvedFirefoxRoot, chromeMapPath: resolvedChromeMap }),
    jsTransform({ firefoxRoot: resolvedFirefoxRoot, chromeMapPath: resolvedChromeMap }),
    codegen({ componentGlobs, firefoxRoot: resolvedFirefoxRoot }),
    docs({
      firefoxRoot: resolvedFirefoxRoot,
      chromeMapPath: resolvedChromeMap,
      componentGlobs,
      docGlobs: ['browser/components/storybook/docs/*.stories.md'],
    }),
  ],
});
