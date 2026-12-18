import js        from '@eslint/js';
import globals   from 'globals';
import stylistic from '@stylistic/eslint-plugin';

export default [
  { ignores: ['node_modules/', 'coverage/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    plugins: { '@stylistic': stylistic },
    rules: {
      'no-var':       'error',
      'prefer-const': 'error',
      eqeqeq:         ['error', 'always'],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@stylistic/indent':        ['error', 2],
      '@stylistic/quotes':        ['error', 'single', { avoidEscape: true, allowTemplateLiterals: 'always' }],
      '@stylistic/semi':          ['error', 'always'],
      '@stylistic/comma-dangle':  ['error', 'always-multiline'],
      '@stylistic/eol-last':      ['error', 'always'],
      '@stylistic/no-trailing-spaces': 'error',
      '@stylistic/max-len':       ['warn', { code: 140, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreUrls: true }],
    },
  },
  { files: ['tests/**'], rules: { '@stylistic/max-len': 'off' } },
];
