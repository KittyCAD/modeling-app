import { PluginCallback } from '@src/lib/personalPlugins/callback'

// A plugin can bypass the TypeScript SDK. Copy just the fields the command
// palette accepts and require a callback that the host bound to this runtime.
// The host supplies the command's namespace and scope.
export function readCommandContribution(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(value.id) ||
    !('title' in value) ||
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    value.title.length > 120
  ) {
    return new Error('Commands require a short id and title.')
  }
  if (!('run' in value) || !(value.run instanceof PluginCallback))
    return new Error('The command’s run property must be a function.')
  return { id: value.id, title: value.title, run: value.run.invoke }
}
