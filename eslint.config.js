import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // `worktrees/` holds nested git checkouts of this same repo, on other branches.
  // Linting them reports another branch's in-progress errors as this tree's, and
  // re-lints every file once per worktree. The rest are gitignored tool output.
  {
    ignores: [
      '.zudo-local/**',
      'dist',
      '.cloudflare/**',
      '**/dist-editor',
      '**/dist-site',
      '**/.zudo-site-project',
      'packages/*/cms/{compositions,content,mappings,sitemaps,workspaces}/**',
      '**/dist',
      'coverage',
      'worktrees/**',
      'work/**',
      'server/generated/**',
      'server/hosted-content/**',
      'server/hosted-teams/**',
      'server/metadata.mjs',
      'server/metadata.d.mts',
      'server/authoring.mjs',
      'server/authoring.d.mts',
      'server/editing.d.mts',
      'server/site-build.mjs',
      'server/site-build.d.mts',
      'server/host-document.mjs',
      'server/host-document.d.mts',
      'server/site-project.d.mts',
      'server/vite.d.mts',
      'server/config-public.d.mts',
      'server/artifacts-sync.mjs',
      'server/artifacts-sync.d.mts',
      '.vite/**',
      '.artifacts/**',
      'test-results/**',
      'playwright-report/**',
      'doc/**',
      'styleguide/**',
    ],
  },
  {
    files: ['bin/**/*.mjs', 'scripts/**/*.mjs', 'plugins/**/*.mjs', 'server/**/*.mjs', 'packages/*/bin/**/*.mjs'],
    languageOptions: {
      globals: {
        URL: 'readonly',
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['preact', 'preact/*', 'preact-*', '@preact/*', '@testing-library/preact'], message: 'The tool runs on zudo-react (@takazudo/zfb/zudo-react); there is no Preact runtime.' }],
      }],
    },
  },
  {
    files: ['verification/artifacts-sync/*.mjs'],
    languageOptions: { globals: { Response: 'readonly', URL: 'readonly' } },
  },
  {
    files: ['fixtures/hosted-content-consumer/**/*.mjs'],
    languageOptions: { globals: { URL: 'readonly', console: 'readonly', process: 'readonly', Buffer: 'readonly', fetch: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', structuredClone: 'readonly' } },
  },
  {
    files: ['fixtures/hosted-content-consumer/browser-proof.mjs'],
    languageOptions: { globals: { window: 'readonly', localStorage: 'readonly' } },
  },
  {
    // The browser lane passes callbacks to page.evaluate/addInitScript, which run in the page.
    files: ['fixtures/hosted-teams-console/*.mjs'],
    languageOptions: { globals: { URL: 'readonly', console: 'readonly', process: 'readonly', setTimeout: 'readonly', document: 'readonly', window: 'readonly' } },
  },
  {
    // These are the only files that import the two virtual modules declared in
    // `src/features/composer/pack-config.d.ts`; each carries an explicit
    // triple-slash reference so every `tsc -b` program that reaches it also
    // sees the declaration (issue #667/#668). Scoped narrowly rather than a
    // blanket allowance for the rule.
    files: [
      'src/main.tsx',
      'src/hosted-demo/main.tsx',
      'src/features/composer/active-pack.ts',
      'src/features/composer/preview/preview-entry.ts',
      'src/features/delivery/visitor-entry.ts',
    ],
    rules: {
      '@typescript-eslint/triple-slash-reference': 'off',
    },
  },
);
