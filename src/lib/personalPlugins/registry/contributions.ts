import { deferOperation } from '@src/lib/commands/operation'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import {
  PluginCallback,
  type GuestContribution,
  type PluginRuntime,
} from '@src/lib/personalPlugins/runtime'
import type { PluginPermission } from '@src/lib/personalPlugins/permissions'
import { isErr } from '@src/lib/trap'
import type { Extension } from 'plankton'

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
  return {
    id: value.id,
    title: value.title,
    run: value.run.invoke,
    observedPermissions: value.run.observedPermissions,
  }
}

export type PersonalContributionOwner =
  | { kind: 'preview' }
  | { kind: 'personal'; installationId: string }

/**
 * A trusted ZDS feature translates a guest value into a Plankton extension.
 * Keep preparation free of side effects. A later contribution can still
 * invalidate the whole batch before the registry sees it.
 */
export interface PersonalContributionAdapter {
  requiredPermissions: readonly PluginPermission[]
  prepare: (
    definition: unknown,
    context: {
      namespace: string
      granted: (permission: PluginPermission) => boolean
      pluginName: string
      owner: PersonalContributionOwner
      contributions: readonly GuestContribution[]
    }
  ) => Extension | Error
}

// Registering a command adds a palette entry. It grants no access to ZDS.
// Use the installation namespace for lookup because titles and local IDs
// come from plugin authors. QuickJS checks each privileged call separately.
export const commandAdapter: PersonalContributionAdapter = {
  requiredPermissions: [],
  prepare: (value, { namespace, pluginName }) => {
    const command = readCommandContribution(value)
    if (isErr(command)) return command
    const { id, title, run } = command
    return provideCommand({
      id: `${namespace}.${id}`,
      name: `${namespace}.${id}`,
      displayName: `${pluginName}: ${title}`,
      icon: 'function',
      groupId: namespace,
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      operation: deferOperation(run),
    })
  },
}

export function prepareContributions(
  runtime: PluginRuntime,
  namespace: string,
  adapters: Partial<
    Record<GuestContribution['contract'], PersonalContributionAdapter>
  >,
  owner: PersonalContributionOwner = { kind: 'preview' }
): Extension[] | Error {
  const items: Extension[] = []
  for (const contribution of runtime.contributions) {
    if (contribution.contract === 'service@1')
      return new Error('Service handlers are private to the broker')
    const adapter = adapters[contribution.contract]
    if (!adapter)
      return new Error(`Missing adapter for ${contribution.contract}`)
    if (
      adapter.requiredPermissions.some(
        (permission) => !runtime.allows(permission)
      )
    )
      return new Error(
        `Permission denied for contribution: ${contribution.contract}`
      )
    const item = adapter.prepare(contribution.definition, {
      namespace,
      granted: runtime.allows,
      pluginName: runtime.pluginName,
      owner,
      contributions: runtime.contributions,
    })
    if (isErr(item)) return item
    items.push(item)
  }
  return items
}
