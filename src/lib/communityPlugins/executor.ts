import {
  compilePlugin,
  isRustPluginPath,
  matchesJavaScriptPluginSource,
} from '@src/lib/communityPlugins/source'
import { compileRustPlugin } from '@src/lib/communityPlugins/rustCompiler'
import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import { isErr } from '@src/lib/trap'

export const pluginCompiler = defineExecutorCapability({
  id: 'communityPlugins.compile',
  matches: matchesJavaScriptPluginSource,
  async execute(contents) {
    const source = await compilePlugin(contents)
    return isErr(source) ? source : { source }
  },
})

export const rustPluginCompiler = defineExecutorCapability({
  id: 'communityPlugins.compileRust',
  matches: ({ src }) => isRustPluginPath(src),
  async execute(contents, { signal }) {
    const source = await compileRustPlugin(contents, signal)
    return isErr(source) ? source : { source }
  },
})
