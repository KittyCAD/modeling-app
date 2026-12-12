import type { AreaBinding } from './contract.ts'
import { checkedPath } from '../file-system/contract.ts'
import type { RelativePath, Resource } from '../file-system/contract.ts'

export interface CloudAccount {
  readonly accountId: string
  readonly environment: string
}

export type PinReference =
  | { readonly source: 'global'; readonly workspaceId: string; readonly name: string }
  | { readonly source: 'local'; readonly scope: 'file' | 'folder'; readonly name: string }
  | (CloudAccount & {
    readonly source: 'cloud'
    readonly scope: 'file' | 'folder'
    readonly projectId: string
    readonly path: RelativePath
    readonly name: string
  })

/** The layout can carry a portable reference, a live binding for this visit, or both. */
export type AreaPin =
  | { readonly reference: PinReference; readonly binding?: AreaBinding }
  | { readonly binding: AreaBinding; readonly reference?: undefined }

export function cloudReference(resource: Resource, account: CloudAccount | undefined): Extract<PinReference, { source: 'cloud' }> | undefined {
  if (resource.origin !== 'zoo-cloud' || !account) return
  const anchor = resource.kind === 'folder' ? resource : resource.folder
  const root = anchor?.projectRoot ?? anchor
  if (!root?.id.startsWith('cloud-project:')) return
  const projectId = root.id.slice('cloud-project:'.length)
  if (!projectId) return
  return { ...account, source: 'cloud', scope: resource.kind, projectId, path: resource.path, name: resource.name }
}

export function pinBinding(binding: AreaBinding, account?: CloudAccount): AreaPin {
  if (binding.scope === 'extension') return { binding }
  if (binding.scope === 'global') return {
    binding, reference: { source: 'global', workspaceId: binding.workspace.id, name: binding.workspace.name },
  }
  const { resource } = binding
  const reference = resource.origin === 'zoo-cloud' ? cloudReference(resource, account)
    : { source: 'local' as const, scope: resource.kind, name: resource.name }
  return reference ? { binding, reference } : { binding }
}

export function parsePinReference(value: unknown): PinReference | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { source, workspaceId, name, scope, accountId, environment, projectId, path } = value as Record<string, unknown>
  if (typeof name !== 'string' || !name) return
  if (source === 'global' && typeof workspaceId === 'string' && workspaceId) return { source, workspaceId, name }
  if (scope !== 'file' && scope !== 'folder') return
  if (source === 'local') return { source, scope, name }
  if (source !== 'cloud' || typeof accountId !== 'string' || !accountId || typeof environment !== 'string' || !environment
    || typeof projectId !== 'string' || !projectId || !Array.isArray(path)
    || path.length > 64 || path.some((part) => typeof part !== 'string') || (scope === 'file' && !path.length)) return
  try {
    return { source, name, scope, accountId, environment, projectId, path: checkedPath(path) }
  } catch {
    return
  }
}

export function serializeLayout(_key: string, value: unknown) {
  if (_key === 'pin') return (value as AreaPin | undefined)?.reference
  return value
}
