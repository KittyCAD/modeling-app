// @ts-ignore: No types available
import { lezer } from '@lezer/generator/rollup'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import version from 'vite-plugin-package-version'
import topLevelAwait from 'vite-plugin-top-level-await'
import viteTsconfigPaths from 'vite-tsconfig-paths'
import { configDefaults, defineConfig } from 'vitest/config'
import { createCustomLogger, indexHtmlCsp } from './vite.base.config'
import { wasmFactory } from './vite.wasm-factory'

export default defineConfig(({ command, mode }) => {
  const zookeeperProxyTarget =
    command === 'serve' && mode === 'development'
      ? loadEnv(mode, process.cwd(), 'ZOO_DEV_').ZOO_DEV_ZOOKEEPER_PROXY_TARGET
      : undefined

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
      proxy: zookeeperProxyTarget
        ? {
            '^/ws/ml/copilot(?:\\?|$)': {
              target: zookeeperProxyTarget,
              ws: true,
              changeOrigin: true,
              bypass: (_request, response) => (response ? false : undefined),
              configure(proxy) {
                // A Zoo session cookie can authenticate the upgrade before
                // the client sends the dev token in its first message.
                proxy.on('proxyReqWs', (request) => {
                  request.removeHeader('cookie')
                  request.removeHeader('authorization')
                })
              },
            },
          }
        : undefined,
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
        ...(mode === 'development' ||
        (process.env.VERCEL_ENV === 'preview' &&
          process.env.VITE_LOCAL_MINI_ENABLED !== 'false') ||
        (process.env.VERCEL_ENV === 'production' &&
          process.env.VITE_LOCAL_MINI_ENABLED === 'true' &&
          !!process.env.VITE_LOCAL_MODEL_ASSET_PATH)
          ? []
          : [
              {
                find: /^@src\/lib\/localModeling\/command$/,
                replacement: '/src/lib/localModeling/commandDisabled.ts',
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
