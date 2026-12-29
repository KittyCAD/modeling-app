import { requireSuccess } from '@src/lib/editors/testViews'
import { readCommandContribution } from '@src/lib/personalPlugins/commandContribution'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'

/** Exercise the same command binding as the palette, including after disposal. */
export function firstCommand(runtime: PluginRuntime) {
  const entry = runtime.contributions.find(({ kind }) => kind === 'command')
  return requireSuccess(readCommandContribution(entry?.definition)).run
}
