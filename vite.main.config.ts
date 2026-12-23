// @ts-ignore: No types available
import { lezer } from '@lezer/generator/rollup'
import viteJsPluginReact from '@vitejs/plugin-react'
import type { ConfigEnv } from 'vite'
import { mergeConfig } from 'vite'
import vitePluginPackageVersion from 'vite-plugin-package-version'
import viteTsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'
import { configDefaults } from 'vitest/config'

import {
  external,
  getBuildConfig,
  ignoredWatchPathGlobs,
} from './vite.base.config'
import { wasmFactory } from './vite.wasm-factory'

// https://vitejs.dev/config
export default defineConfig((env) => {
  const forgeEnv = env as ConfigEnv<'build'>
  const { forgeConfigSelf } = forgeEnv
  const config = {
    server: {
      open: true,
      port: 3000,
      watch: {
        ignored: ignoredWatchPathGlobs,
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
        provider: 'v8',
      },
      exclude: [...configDefaults.exclude, '**/e2e/**/*'],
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
        : ['verbose', 'hanging-process'],
      testTimeout: 1000,
      hookTimeout: 1000,
      teardownTimeout: 1000,
    },
    build: {
      lib: {
        entry: forgeConfigSelf?.entry ?? 'src/main.ts',
        fileName: () => '[name].cjs',
        formats: ['cjs'],
      },
      rolldownOptions: {
        external: [...external, 'yargs/helpers'],
      },
    },
    resolve: {
      // Load the Node.js entry.
      mainFields: ['module', 'jsnext:main', 'jsnext'],
      alias: {
        '@kittycad/codemirror-lsp-client':
          '/packages/codemirror-lsp-client/src',
      },
    },
    plugins: [
      wasmFactory(),
      viteJsPluginReact({
        babel: {
          plugins: [['module:@preact/signals-react-transform']],
        },
      }),
      viteTsconfigPaths(),
      vitePluginPackageVersion(),
      lezer(),
    ],
    worker: {
      plugins: () => [wasmFactory(), viteTsconfigPaths()],
    },
    // Direct Vite builds for electron-builder do not run Forge's plugin.
    define: forgeEnv.forgeConfig
      ? {}
      : {
          MAIN_WINDOW_VITE_DEV_SERVER_URL: 'undefined',
          MAIN_WINDOW_VITE_NAME: JSON.stringify('main_window'),
        },
  }

  return mergeConfig(getBuildConfig(forgeEnv), config)
})
