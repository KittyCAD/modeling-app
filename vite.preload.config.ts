import type { ConfigEnv, UserConfig } from 'vite'
import { defineConfig, mergeConfig } from 'vite'
import viteTsconfigPaths from 'vite-tsconfig-paths'

import { external, getBuildConfig } from './vite.base.config'

// https://vitejs.dev/config
export default defineConfig((env) => {
  const forgeEnv = env as ConfigEnv<'build'>
  const { root, mode, forgeConfigSelf } = forgeEnv
  const config: UserConfig = {
    root,
    mode,
    base: './',
    build: {
      lib: {
        entry: forgeConfigSelf?.entry ?? 'src/preload.ts',
        fileName: () => '[name].cjs',
        formats: ['cjs'],
      },
      rolldownOptions: {
        external,
        output: { codeSplitting: false },
      },
    },
    resolve: {
      // Load the Node.js entry.
      mainFields: ['module', 'jsnext:main', 'jsnext'],
    },
    plugins: [viteTsconfigPaths()],
    worker: {
      plugins: () => [viteTsconfigPaths()],
    },
  }

  return mergeConfig(getBuildConfig(forgeEnv), config)
})
