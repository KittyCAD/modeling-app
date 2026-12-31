import type { PluginSource } from '@src/lib/personalPlugins/source'
import { pluginAccess } from '@src/lib/personalPlugins/permissions'
import { requireSuccess } from '@src/lib/editors/testViews'
import { readCommandContribution } from '@src/lib/personalPlugins/registry/contributions'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'

/** Exercise the same command binding as the palette, including after disposal. */
export function firstCommand(runtime: PluginRuntime) {
  const entry = runtime.contributions.find(
    ({ contract }) => contract === 'command@1'
  )
  return requireSuccess(readCommandContribution(entry?.definition)).run
}

// Exercise the sandbox's denial path even if the session would wait for approval.
export function runtimeAccess(
  source: PluginSource,
  grants: ReadonlySet<string> = new Set(['ui.notify'])
) {
  return pluginAccess(source, grants)
}
