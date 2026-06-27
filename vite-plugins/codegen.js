// @ts-check
// Vite plugin: discovers Firefox component entry points via glob and emits a root index.mjs.
//
// buildInput() is called from vite.build.js before defineConfig() to build the Rollup input map.
// The plugin's generateBundle hook emits a root index.mjs re-exporting all entries.

import path from 'node:path';
import fs from 'node:fs';
import { glob } from 'glob';

/**
 * Resolves glob patterns against firefoxRoot and returns a Rollup input map.
 *
 * @param {{ firefoxRoot: string, componentGlobs: string[], stylesheetGlobs?: string[] }} opts
 * @returns {Promise<Record<string, string>>}
 */
export async function buildInput({ firefoxRoot, componentGlobs, stylesheetGlobs = [] }) {
  /** @type {Record<string, string>} */
  const input = {};

  for (const pattern of componentGlobs) {
    const base = globBase(pattern);
    // Component files (exclude stories)
    const files = await glob(pattern, { cwd: firefoxRoot, absolute: true, ignore: '**/*.stories.mjs' });
    for (const file of files) {
      const rel = path.relative(path.join(firefoxRoot, base), file);
      const name = 'components/' + rel.replace(/\.[mc]?js$/, '');
      input[name] = file;
    }
    // Stories files (separate entry points, not bundled with components)
    const storiesPattern = pattern.replace(/\.mjs$/, '.stories.mjs');
    const storiesFiles = await glob(storiesPattern, { cwd: firefoxRoot, absolute: true });
    for (const file of storiesFiles) {
      const rel = path.relative(path.join(firefoxRoot, base), file);
      const name = 'components/' + rel.replace(/\.[mc]?js$/, '');
      input[name] = file;
    }
  }

  for (const pattern of stylesheetGlobs) {
    const base = globBase(pattern);
    const files = await glob(pattern, { cwd: firefoxRoot, absolute: true });
    for (const file of files) {
      const rel = path.relative(path.join(firefoxRoot, base), file);
      const name = 'styles/' + rel.replace(/\.css$/, '');
      input[name] = file;
    }
  }

  return input;
}

/**
 * Returns the static directory prefix of a glob pattern — everything before the first wildcard.
 * e.g. "toolkit/content/widgets/moz-*\/moz-*.mjs" → "toolkit/content/widgets/"
 * @param {string} pattern
 * @returns {string}
 */
function globBase(pattern) {
  const parts = pattern.split('/');
  const firstGlob = parts.findIndex(p => p.includes('*'));
  return firstGlob === -1 ? '' : parts.slice(0, firstGlob).join('/') + '/';
}

/**
 * @param {{ componentGlobs: string[], firefoxRoot: string }} opts
 * @returns {import('vite').Plugin}
 */
export default function codegen({ componentGlobs: _componentGlobs, firefoxRoot }) {
  return {
    name: 'firefox-codegen',

    generateBundle(_opts, bundle) {
      // NOTE: do NOT emit lit.all.mjs here. The Storybook alias in main.js
      // maps the bare specifier "lit.all.mjs" → lit-all-shim.mjs → npm lit.
      // Emitting the Firefox-vendored lit.all.mjs as a static asset would make
      // it available at /dependencies/lit.all.mjs, which causes a second Lit
      // instance to load (Firefox Lit 3.x alongside npm Lit 4.x) whenever a
      // module is fetched from that static URL instead of through Vite's pipeline.
      const entryFileNames = Object.entries(bundle)
        .filter(([fileName, chunk]) => chunk.type === 'chunk' && chunk.isEntry && fileName.startsWith('components/'))
        .map(([fileName]) => fileName)
        .sort();

      const exports = entryFileNames
        .map(f => `export * from './${f}';`)
        .join('\n');

      this.emitFile({
        type: 'asset',
        fileName: 'index.mjs',
        source: exports + '\n',
      });
    },
  };
}
