import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  // vendor/ is a verbatim copy of another repository: it is linted there, not here.
  { ignores: ['node_modules/', 'vendor/', 'out/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  { files: ['scripts/**/*.mjs', 'src/workers/*.mjs'], languageOptions: { globals: globals.node } },
  prettier,
);
