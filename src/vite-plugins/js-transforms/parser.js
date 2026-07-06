// @ts-check
import { parse as babelParse } from '@babel/parser';

export const parser = {
  /** @param {string} source */
  parse(source) {
    return babelParse(source, {
      sourceType: 'module',
      strictMode: false,
      allowImportExportEverywhere: true,
      allowReturnOutsideFunction: true,
      startLine: 1,
      tokens: true,
      plugins: ['classProperties', 'classStaticBlock'],
    });
  },
};
