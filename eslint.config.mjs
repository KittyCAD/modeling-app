// Must stay first: points typescript-eslint at TS 5 before the parser loads.
import './scripts/register-typescript-eslint-typescript.cjs'
import { fixupConfigRules, fixupPluginRules } from '@eslint/compat'
import { FlatCompat } from '@eslint/eslintrc'
import js from '@eslint/js'
import typescriptEslint from '@typescript-eslint/eslint-plugin'
import tsParser from '@typescript-eslint/parser'
import cssModules from 'eslint-plugin-css-modules'
import jsxA11Y from 'eslint-plugin-jsx-a11y'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactPerf from 'eslint-plugin-react-perf'
import suggestNoThrow from 'eslint-plugin-suggest-no-throw'
import { defineConfig, globalIgnores } from 'eslint/config'
import noCodemirrorPrintableKeymapKeystrokes from './src/eslint/rules/no-codemirror-printable-keymap-keystrokes.mjs'
import noDirectFsZdsIo from './src/eslint/rules/no-direct-fszds-io.mjs'
import noInternalFileSystemImports from './src/eslint/rules/no-internal-file-system-imports.mjs'
import noReactRouterHooks from './src/eslint/rules/no-react-router-hooks.mjs'
import interactionExpectations from './src/eslint/rules/interaction-expectations.mjs'
import preferThemeUtilities from './src/eslint/rules/prefer-theme-utilities.mjs'
import noArtificialDelay from './src/eslint/rules/no-artificial-delay.mjs'
import noLongUiAnimation from './src/eslint/rules/no-long-ui-animation.mjs'
import performanceExceptions from './src/eslint/rules/performance-exceptions.mjs'
import cssParser from './src/eslint/css-parser.mjs'
import createPerformanceDirectivesProcessor from './src/eslint/performance-directives.mjs'

const performanceRules = {
  'zds/no-artificial-delay': 'error',
  'zds/no-long-ui-animation': 'error',
  'zds/performance-exceptions': 'error',
}

const zdsPlugin = {
  rules: {
    'prefer-theme-utilities': preferThemeUtilities,
    'interaction-expectations': interactionExpectations,
    'no-codemirror-printable-keymap-keystrokes':
      noCodemirrorPrintableKeymapKeystrokes,
    'no-direct-fszds-io': noDirectFsZdsIo,
    'no-internal-file-system-imports': noInternalFileSystemImports,
    'no-react-router-hooks': noReactRouterHooks,
    'no-artificial-delay': noArtificialDelay,
    'no-long-ui-animation': noLongUiAnimation,
    'performance-exceptions': performanceExceptions,
  },
}

// These are capabilities, not general-purpose utilities. Keep their import
// surface at the runtime owners; public module objects cannot allocate contexts.
const wasmCapabilities = [
  {
    regex: 'kcl-wasm-lib/pkg/',
    owners: ['src/lib/wasmRuntime.ts'],
    message: 'Import Wasm utilities from @src/lib/wasm_lib_wrapper.',
  },
  {
    regex: '(^|/)wasmRuntime(\\.ts)?$',
    owners: [
      'src/lib/wasm_lib_wrapper.ts',
      'src/lang/wasmUtils.ts',
      'src/lang/wasmUtilsNode.ts',
      'src/lang/lsp/worker.ts',
      'src/lib/rustContext/index.ts',
      'src/lib/kcl/execution/runtime.ts',
      'src/lib/exceptions.ts',
    ],
    message:
      'The native Wasm runtime is private to initialization and recovery.',
  },
  {
    regex: '(^|/)rustContext(/index)?(\\.ts)?$',
    importNames: ['createRustContext'],
    owners: [
      'src/lib/rustContext/registry/extension.ts',
      'src/lib/kcl/machine/host.ts',
      'src/unitTestUtils.ts',
    ],
    message: 'Use the registry-owned RustContext service.',
  },
  {
    regex: '(^|/)kcl/execution/runtime(\\.ts)?$',
    importNames: ['createKclRuntime'],
    owners: [
      'src/lib/kcl/scene/open.ts',
      'src/lib/kcl/machine/hostTestUtils.ts',
    ],
    message: 'KCL runtime allocation belongs to the scene owner.',
  },
  {
    regex: '(^|/)rustContext(/index)?(\\.ts)?$',
    importNames: ['recoverRustContext'],
    owners: ['src/lib/exceptions.ts'],
    message: 'Only genuine Wasm crash recovery may replace the runtime.',
  },
  {
    regex: '(^|/)wasmUtils(\\.ts)?$',
    importNames: ['initialiseWasm', 'startWasmFromBuffer'],
    owners: ['src/registry/extensions/wasm/index.ts'],
    message: 'Wasm initialization belongs to registry bootstrap.',
  },
  {
    regex: '(^|/)wasmUtilsNode(\\.ts)?$',
    importNames: ['initialiseWasmNode', 'loadAndInitialiseWasmInstance'],
    owners: ['src/main.ts', 'src/unitTestUtils.ts'],
    message:
      'Node Wasm initialization belongs to startup and integration fixtures.',
  },
]
const wasmOwners = [
  ...new Set(wasmCapabilities.flatMap(({ owners }) => owners)),
]

const restrictedSyntax = [
  'error',
  {
    selector:
      "CallExpression[callee.object.name='Array'][callee.property.name='isArray']",
    message: 'Use isArray() in lib/utils.ts instead of Array.isArray().',
  },
  {
    selector:
      "CallExpression[callee.object.name='TOML'][callee.property.name='stringify']",
    message:
      'Do not use TOML.stringify directly. Use the wrappers in e2e/playwright/lib/settingsSupport instead like settingsToToml.',
  },
  {
    selector:
      "CallExpression[callee.object.name='TOML'][callee.property.name='parse']",
    message:
      'Do not use TOML.parse directly. Use the wrappers in e2e/playwright/lib/settingsSupport instead like tomlToSettings.',
  },
  {
    selector:
      "CallExpression[callee.property.name='split'] > Literal[value='/']",
    message: "Avoid using split with '/'.",
  },
  {
    selector:
      "CallExpression[callee.property.name='join'] > Literal[value='/']",
    message: "Avoid using join with '/'.",
  },
]

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
})

export default defineConfig([
  globalIgnores([
    'rust/**/*.ts',
    '!rust/kcl-language-server/client/src/**/*.ts',
    '**/*.typegen.ts',
    '**/*.stories.{ts,tsx}',
    'packages/codemirror-lsp-client/dist/*',
    '**/.vscode-test',
  ]),
  {
    files: ['**/*.ts', '**/*.tsx'],
    // Lit owns listener binding and public validation; use its package parser and performance policy below.
    ignores: ['packages/ui-components/src/web-components/**'],
    linterOptions: {
      reportUnusedDisableDirectives: false,
    },
    extends: fixupConfigRules(
      compat.extends(
        'plugin:css-modules/recommended',
        'plugin:jsx-a11y/recommended',
        'plugin:react-hooks/recommended'
      )
    ),

    plugins: {
      'react-perf': reactPerf,
      'css-modules': fixupPluginRules(cssModules),
      'jsx-a11y': fixupPluginRules(jsxA11Y),
      react,
      'react-hooks': fixupPluginRules(reactHooks),
      'suggest-no-throw': suggestNoThrow,
      '@typescript-eslint': typescriptEslint,
      zds: zdsPlugin,
    },

    languageOptions: {
      parser: tsParser,
      ecmaVersion: 5,
      sourceType: 'script',

      parserOptions: {
        project: './tsconfig.json',
      },
    },

    settings: {
      react: {
        version: 'detect',
      },
    },

    rules: {
      'no-array-constructor': 'off',
      '@typescript-eslint/no-array-constructor': 'error',
      '@typescript-eslint/no-array-delete': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-duplicate-enum-values': 'error',
      '@typescript-eslint/no-duplicate-type-constituents': 'error',
      '@typescript-eslint/no-empty-object-type': 'error',
      '@typescript-eslint/no-extra-non-null-assertion': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-for-in-array': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',

      '@typescript-eslint/no-invalid-void-type': [
        'error',
        {
          allowAsThisParameter: true,
        },
      ],

      '@typescript-eslint/no-misused-new': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-namespace': 'error',
      '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
      '@typescript-eslint/no-redundant-type-constituents': 'error',
      '@typescript-eslint/no-this-alias': 'warn',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/no-unnecessary-type-constraint': 'error',
      '@typescript-eslint/no-unnecessary-type-parameters': 'error',
      'no-unused-vars': 'off',

      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          varsIgnorePattern: '^_',
          argsIgnorePattern: '^_',
          ignoreRestSiblings: true,
          vars: 'all',
          args: 'none',
        },
      ],

      '@typescript-eslint/no-unsafe-unary-minus': 'error',
      '@typescript-eslint/no-unused-expressions': 'error',
      '@typescript-eslint/no-wrapper-object-types': 'error',
      'no-throw-literal': 'off',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/prefer-as-const': 'warn',
      '@typescript-eslint/prefer-namespace-keyword': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/restrict-plus-operands': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/unbound-method': 'error',
      'jsx-a11y/click-events-have-key-events': 'off',
      'jsx-a11y/no-autofocus': 'off',
      'jsx-a11y/no-noninteractive-element-interactions': 'off',
      'react/no-unknown-property': 'error',

      'no-restricted-globals': [
        'error',
        {
          name: 'isNaN',
          message: 'Use Number.isNaN() instead.',
        },
      ],

      'no-restricted-syntax': restrictedSyntax,

      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@e2e/playwright/test-utils', '**/playwright/test-utils'],
              message:
                'Use injected Playwright fixtures for UI actions or a focused e2e/playwright/lib support module.',
            },
            {
              group: ['./*', '../*', '!./*.css', '!../*.css'],
              message: 'Use absolute imports instead.',
            },
          ],
        },
      ],

      'no-warning-comments': [
        'error',
        {
          terms: ['Menu.setApplicationMenu(null)'],
        },
      ],

      semi: ['error', 'never'],
      'react-hooks/exhaustive-deps': 'error',
      'suggest-no-throw/suggest-no-throw': 'error',
      'zds/no-codemirror-printable-keymap-keystrokes': 'error',
      'zds/interaction-expectations': 'error',
      'zds/no-react-router-hooks': 'error',
    },
  },
  {
    files: [
      'src/**/*.{ts,tsx}',
      'packages/*/src/**/*.{ts,tsx}',
      'rust/kcl-language-server/client/src/**/*.{ts,tsx}',
    ],
    // Waiting in assertions/fixtures is not a product interaction. Production
    // timers are not grandfathered; each functional exception is single-site.
    ignores: [
      '**/*.{test,spec,stories}.{ts,tsx}',
      'src/setupTests.ts',
      'src/test-setup/**',
      'src/mocks/**',
      'src/lib/testHelpers.ts',
      '**/testUtils.ts',
    ],
    processor: createPerformanceDirectivesProcessor(),
    rules: performanceRules,
  },
  {
    files: [
      'tailwind.config.js',
      'src/**/*.{js,jsx}',
      'packages/*/src/**/*.{js,jsx}',
    ],
    ignores: ['**/*.{test,spec,stories}.{js,jsx}'],
    plugins: { zds: zdsPlugin },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    processor: createPerformanceDirectivesProcessor(),
    rules: performanceRules,
  },
  {
    files: ['src/**/*.css', 'packages/*/src/**/*.css'],
    plugins: { zds: zdsPlugin },
    languageOptions: { parser: cssParser },
    processor: createPerformanceDirectivesProcessor(),
    rules: {
      'zds/no-long-ui-animation': 'error',
      'zds/performance-exceptions': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/lib/fileSystem/**/*.{ts,tsx}',
      'src/lib/fs-zds/**/*.{ts,tsx}',
      // These infrastructure boundaries intentionally receive the raw adapter.
      'src/lib/cloudSync/conflictInspection.ts',
      'src/lib/cloudSync/index.ts',
      'src/registry/extensions/fileOperations/index.ts',
      'src/lib/cloudProjects/registry/extension.ts',
      'src/**/*.{test,spec}.{ts,tsx}',
    ],
    rules: {
      'zds/no-direct-fszds-io': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/fileSystem/**/*.{ts,tsx}'],
    rules: {
      'zds/no-internal-file-system-imports': 'error',
    },
  },
  {
    files: ['e2e/**/*.ts'],
    extends: compat.extends('plugin:testing-library/react'),

    rules: {
      'suggest-no-throw/suggest-no-throw': 'off',
      'testing-library/prefer-screen-queries': 'off',
    },
  },
  {
    files: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
    extends: compat.extends('plugin:testing-library/react'),

    rules: {
      'suggest-no-throw/suggest-no-throw': 'off',
    },
  },
  {
    files: [
      'src/registry/extensions/**/*.{ts,tsx}',
      'src/registry/plugins/**/*.{ts,tsx}',
    ],

    rules: {
      'no-restricted-imports': 'off',
    },
  },
  {
    files: ['packages/**/*.{ts,tsx}', 'rust/**/*.ts'],
    extends: compat.extends(),

    rules: {
      'no-restricted-imports': 'off',
    },
  },
  {
    files: [
      'src/**/*.{test,spec}.{ts,tsx}',
      'packages/**/*.{test,spec}.{ts,tsx}',
    ],
    rules: {
      // Tests deliberately exercise throwing providers and rejected callbacks.
      'suggest-no-throw/suggest-no-throw': 'off',
    },
  },
  {
    files: ['packages/ui-components/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { project: ['./packages/ui-components/tsconfig.json'] },
    },
  },
  {
    files: ['packages/ui-components/src/lib/billing.unit.test.ts'],
    rules: {
      // Billing normalizes provider failures, including non-Error throws.
      '@typescript-eslint/only-throw-error': 'off',
    },
  },
  {
    files: [
      'packages/plankton/src/**/*.{ts,tsx}',
      'packages/ui-components/src/web-components/feature-tree/feature-tree-model.ts',
    ],
    rules: {
      // These synchronous validation APIs reject malformed graph structures.
      'suggest-no-throw/suggest-no-throw': 'off',
    },
  },
  // Expand this scope as components migrate; central palettes and test fixtures remain explicit.
  {
    files: [
      'src/lib/{editors,executors,kcl,markdown,png,toml,dot,collaboration}/**/*.{ts,tsx}',
      'src/lib/settings/registry/**/*.{ts,tsx}',
      'src/lib/projectSession/next/ProjectView.tsx',
      'src/components/{TabViewPicker,FilePaneEmptyState}.tsx',
      'packages/ui-components/src/components/{Tabs,TabPicker,EmptyState}/**/*.tsx',
    ],
    ignores: ['**/*.test.*', '**/*.spec.*'],
    rules: { 'zds/prefer-theme-utilities': 'warn' },
  },
  {
    files: [
      'src/lib/{editors,executors,kcl,markdown,png,toml,dot,collaboration}/**/*.css',
      'src/lib/settings/registry/**/*.css',
      'src/components/FilePaneEmptyState.module.css',
      'packages/ui-components/src/components/{Tabs,TabPicker,EmptyState}/**/*.css',
    ],
    languageOptions: { parser: cssParser },
    plugins: {
      zds: zdsPlugin,
    },
    rules: { 'zds/prefer-theme-utilities': 'warn' },
  },
  {
    files: [
      'packages/ui-components/src/web-components/feature-tree-row/feature-tree-row.ts',
    ],
    rules: {
      // Lit binds declarative event handlers to their component instance.
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  // Disjoint scopes prevent a privileged owner from disabling unrelated rules.
  ...[
    { files: ['**/*.{ts,tsx}'], syntax: restrictedSyntax },
    { files: ['**/*.{js,jsx}'], syntax: ['error'] },
    ...wasmOwners.map((owner) => ({
      files: [owner],
      owner,
      syntax: restrictedSyntax,
    })),
  ].map(({ files, owner, syntax }) => {
    const restrictions = wasmCapabilities.filter(
      ({ owners }) => !owner || !owners.includes(owner)
    )
    return {
      files,
      ignores: owner
        ? []
        : [...wasmOwners, '**/*.{test,spec,stories}.{ts,tsx,js,jsx}'],
      plugins: { '@typescript-eslint': typescriptEslint },
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            patterns: restrictions.map(({ owners, ...restriction }) => ({
              ...restriction,
              allowTypeImports: true,
            })),
          },
        ],
        'no-restricted-syntax': [
          ...syntax,
          ...restrictions.map(({ regex, message }) => ({
            selector: `ImportExpression[source.value=/${regex.replaceAll('/', '\\u002F')}/]`,
            message,
          })),
        ],
      },
    }
  }),
])
