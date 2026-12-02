// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'android/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // A module may use another module only through its index.ts, so each one
    // can change inside without breaking the rest. See docs/ARCHITECTURE.md.
    files: ['src/ts/modules/*/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // "../<module>/<file>", but not "../../shared/file" or "../<module>/index".
              regex: '^\\.\\./[^./][^/]*/(?!index(\\.js)?$).+',
              message: 'Import another module through its index.ts (for example "../groceries"), not its internal files.',
            },
          ],
        },
      ],
    },
  },
  prettier
);
