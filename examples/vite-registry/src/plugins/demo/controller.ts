import type { createPluginRuntime } from '../../core/plugin-runtime.ts'
import type { ToolbarAction } from '../../workspace/header.ts'

export function createDemoAction(runtime: ReturnType<typeof createPluginRuntime>): ToolbarAction {
  const id = 'demo'
  const entry = new URL(import.meta.env.BASE_URL + 'live-extension/index.ts', location.href)
  let loaded = false

  return {
    get label() {
      return loaded ? 'Unload extension' : undefined
    },
    async run() {
      if (loaded) runtime.unload(id)
      else await runtime.load(id, entry)
      loaded = !loaded
    },
  }
}
