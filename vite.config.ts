// @ts-ignore: No types available
import { lezer } from '@lezer/generator/rollup'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import version from 'vite-plugin-package-version'
import topLevelAwait from 'vite-plugin-top-level-await'
import viteTsconfigPaths from 'vite-tsconfig-paths'
import { configDefaults, defineConfig } from 'vitest/config'
import { createCustomLogger, indexHtmlCsp } from './vite.base.config'
import { wasmFactory } from './vite.wasm-factory'

export default defineConfig(({ command, mode }) => {
  return {
    customLogger: createCustomLogger(),
    define: {
      'import.meta.env.VERCEL_ENV': JSON.stringify(process.env.VERCEL_ENV),
      'import.meta.env.MODELING_APP_COMMIT_SHA': JSON.stringify(
        process.env.VERCEL_GIT_COMMIT_SHA
      ),
    },
    optimizeDeps: { include: ['fzstd'] },
    server: {
      open: true,
      port: 3000,
      watch: {
        ignored: [
          '**/target/**',
          '**/dist/**',
          '**/build/**',
          '**/test-results/**',
          '**/playwright-report/**',
        ],
      },
    },
    test: {
      pool: 'forks',
      poolOptions: {
        forks: {
          maxForks: 2,
          minForks: 1,
        },
      },
      setupFiles: ['src/setupTests.ts', '@vitest/web-worker'],
      environment: 'happy-dom',
      coverage: {
        provider: 'istanbul', // or 'v8'
      },
      exclude: [...configDefaults.exclude, '**/e2e/**/*.spec.*', 'rust'],
      deps: {
        optimizer: {
          web: {
            include: ['vitest-canvas-mock'],
          },
        },
      },
      clearMocks: true,
      restoreMocks: true,
      mockReset: true,
      reporters: process.env.GITHUB_ACTIONS
        ? ['dot', 'github-actions']
        : // Gotcha: 'hanging-process' is very noisy, turn off by default on localhost
          // : ['verbose', 'hanging-process'],
          ['verbose'],
      testTimeout: 2_000,
      hookTimeout: 1_000,
      teardownTimeout: 1_000,
      retry: 5,
    },
    build: {
      outDir: 'build',
      target: 'es2022',
      rollupOptions:
        process.env.E2E_USE_PREBUILT_APP === '1'
          ? {
              preserveEntrySignatures: 'strict',
              input: {
                app: 'index.html',
                'playwright-test-utils':
                  'e2e/playwright/lib/browserTestUtils.ts',
              },
              output: { entryFileNames: 'assets/[name].js' },
            }
          : undefined,
    },
    // Three 0.184 uses class static blocks that esbuild can minify into
    // anonymous class expressions which crash during startup.
    esbuild: {
      supported: {
        'class-static-blocks': false,
      },
    },
    resolve: {
      alias: [
        // Force browser-safe LSP protocol/RPC entrypoints; the node entries touch
        // worker_threads, which Vite externalizes in client bundles.
        {
          find: /^vscode-jsonrpc$/,
          replacement: 'vscode-jsonrpc/browser',
        },
        {
          find: /^vscode-languageserver-protocol$/,
          replacement: 'vscode-languageserver-protocol/browser',
        },
        { find: 'plankton', replacement: '/packages/plankton/src' },
        {
          find: '@kittycad/codemirror-lsp-client',
          replacement: '/packages/codemirror-lsp-client/src',
        },
        {
          find: '@kittycad/codemirror-lang-kcl',
          replacement: '/packages/codemirror-lang-kcl/src',
        },
        {
          find: '@kittycad/ui-components',
          replacement: '/packages/ui-components/src',
        },
        { find: '@rust', replacement: '/rust' },
        { find: '@e2e', replacement: '/e2e' },
        ...(mode === 'development' || process.env.VERCEL_ENV === 'preview'
          ? []
          : [
              {
                find: /^@src\/lib\/localKclEdit$/,
                replacement: '/src/lib/localKclEditDisabled.ts',
              },
            ]),
        { find: '@src', replacement: '/src' },
        { find: '@public', replacement: '/public' },
        { find: '@root', replacement: '/' },
      ],
    },
    plugins: [
      wasmFactory(),
      nodePolyfills({
        include: ['path'],
      }),
      react({
        babel: {
          plugins: [['module:@preact/signals-react-transform']],
        },
      }),
      indexHtmlCsp(!process.env.VERCEL && mode !== 'development'),
      viteTsconfigPaths(),
      version(),
      lezer(),
      topLevelAwait({
        // The export name of top-level await promise for each chunk module
        promiseExportName: '__tla',
        // The function to generate import names of top-level await promise in each chunk module
        promiseImportName: (i) => `__tla_${i}`,
      }),
    ],
    worker: {
      format: 'es',
      plugins: () => [wasmFactory(), viteTsconfigPaths()],
    },
  }
})
