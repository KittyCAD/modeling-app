// @ts-ignore: No types available
import { lezer } from '@lezer/generator/rollup'
import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'
import { pluginPreview } from './vite.plugin-preview.mjs'
import { wasmFactory } from './vite.wasm-factory'

export default defineConfig({
  plugins: [pluginPreview('desktop'), wasmFactory(), tsconfigPaths(), lezer()],
  test: {
    globalSetup: './src/test-setup/global-setup.ts',
    environment: 'happy-dom',
    setupFiles: ['./src/setupTests.ts'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
    ],
    server: {
      deps: {
        external: [/^playwright(?:\/|$)/, /^@playwright\//],
        inline: [/e2e/, /packages/],
      },
    },
    reporters: [
      'default',
      'junit',
      ...(process.env.GITHUB_ACTIONS === 'true'
        ? (['github-actions'] as const)
        : []),
    ],
    outputFile: {
      junit: 'test-results/junit.xml',
    },
    projects: [
      {
        extends: true,
        // Unit tests mock this native boundary without a generated Wasm build.
        plugins: [
          {
            name: 'unit-wasm-boundary',
            enforce: 'pre',
            resolveId(id) {
              if (
                id === '@rust/kcl-wasm-lib/pkg/kcl_wasm_lib' ||
                id === '@rust/kcl-wasm-lib/pkg/kcl_wasm_lib?wasm-factory'
              )
                return id
            },
          },
        ],
        test: {
          name: 'unit',
          include: [
            'src/**/*.test.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'packages/plankton/src/**/*.test.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'e2e/performance/*.test.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'e2e/playwright/**/*.test.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          setupFiles: ['./src/test-setup/integrationBilling.ts'],
          include: [
            'src/**/*.spec.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            'packages/plankton/src/**/*.spec.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
          ],
          testTimeout: 30_000,
          hookTimeout: 60_000,
          retry: 2,
        },
      },
    ],
  },
})
