import type { PluginSource } from '@src/lib/personalPlugins/source'

export const supportedPluginPermissions = [
  'plugin.call',
  'plugin.serve',
  'ui.notify',
  'document.read',
  'document.runAutomatically',
  'document.write',
] as const

export type PluginPermission = (typeof supportedPluginPermissions)[number]

export function isPluginPermission(value: unknown): value is PluginPermission {
  return supportedPluginPermissions.some((permission) => permission === value)
}

export type RequestedPermissions =
  | { kind: 'supported'; permissions: readonly PluginPermission[] }
  | {
      kind: 'unsupported'
      unsupported: readonly string[]
      permissions: readonly string[]
    }

// Plugin Builder writes the full permission list back to the source when
// the author toggles a checkbox. Keep unfamiliar names through that edit
// and list them separately so review can explain why approval is blocked.
export function parsePermissions(
  names: readonly string[]
): RequestedPermissions {
  const permissions: PluginPermission[] = []
  const unsupported: string[] = []
  const requested = [...new Set(names)]
  for (const name of requested) {
    if (isPluginPermission(name)) permissions.push(name)
    else unsupported.push(name)
  }
  return unsupported.length
    ? { kind: 'unsupported', unsupported, permissions: requested }
    : { kind: 'supported', permissions }
}

// Even a previously approved installation may have lost a grant. Bind the
// sandbox to the intersection of what this build declared and what remains.
export function pluginAccess(
  source: PluginSource,
  grants: ReadonlySet<string>
) {
  const request = source.manifest.permissions
  const allowed = new Set(
    request.kind === 'supported'
      ? request.permissions.filter((permission) => grants.has(permission))
      : []
  )
  return {
    source,
    allows: (permission: PluginPermission) => allowed.has(permission),
  }
}

export type PluginAccess = ReturnType<typeof pluginAccess>
export interface ApprovedPlugin extends PluginAccess {
  kind: 'approved'
  permissions: readonly PluginPermission[]
}
export interface PendingApproval {
  kind: 'requested'
  source: PluginSource
  permissions: readonly PluginPermission[]
  missing: readonly PluginPermission[]
}

// Sessions can only start the approved case. A pending approval has no way
// to invoke a host operation, and an unsupported request has no approve action.
export function reviewPlugin(
  source: PluginSource,
  grants: ReadonlySet<string>
):
  | ApprovedPlugin
  | PendingApproval
  | Extract<RequestedPermissions, { kind: 'unsupported' }> {
  const request = source.manifest.permissions
  if (request.kind === 'unsupported') return request
  const access = pluginAccess(source, grants)
  const { permissions } = request
  const missing = permissions.filter((permission) => !access.allows(permission))
  return missing.length
    ? { kind: 'requested', source, permissions, missing }
    : { kind: 'approved', ...access, permissions }
}
export const pluginPermissionLabels: Record<
  PluginPermission,
  { title: string; description: string }
> = {
  'plugin.call': {
    title: 'Send data to other installed plugins',
    description:
      'Commands can share data, including this plugin’s settings, with the listed plugins. Those plugins can retain and share it.',
  },
  'plugin.serve': {
    title: 'Answer requests from other plugins',
    description:
      'Any approved caller can send data to this plugin and receive its replies.',
  },
  'ui.notify': {
    title: 'Show notifications',
    description: 'Display a message in ZDS when a user runs a plugin command.',
  },
  'document.read': {
    title: 'Read the document you run the plugin on',
    description:
      'Read a snapshot of that open document, including unsaved text.',
  },
  'document.runAutomatically': {
    title: 'Run automatically in the plugin view',
    description:
      'Read and process matching documents whenever the plugin view is active, including as you edit.',
  },
  'document.write': {
    title: 'Edit the document you run the plugin on',
    description: 'Apply a proposed text edit when you choose an edit action.',
  },
}
