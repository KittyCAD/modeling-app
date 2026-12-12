import { facet } from '../core/architecture.ts'
import type { FileResource, FolderResource } from '../file-system/contract.ts'
import type { GlobalWorkspace, WorkspaceInstance, WorkspaceScope } from './model.ts'

export type AreaBinding =
  | { readonly scope: 'global'; readonly workspace: GlobalWorkspace }
  | { readonly scope: 'folder'; readonly resource: FolderResource }
  | { readonly scope: 'file'; readonly resource: FileResource }
  | { readonly scope: 'extension'; readonly kind: string; readonly key: string; readonly name: string; readonly value: unknown }

export interface AreaContext {
  readonly workspace: WorkspaceInstance
  readonly binding: AreaBinding
}

export interface AreaType {
  readonly id: string
  readonly label: string
  readonly icon?: () => HTMLElement | SVGElement
  readonly scope?: string
  readonly matches?: (binding: AreaBinding) => boolean
  readonly mount: (host: HTMLElement, context: AreaContext) => void | (() => void)
}

export function allowsAreaScope(workspace: WorkspaceScope, area: WorkspaceScope = 'global') {
  const rank = { global: 0, folder: 1, file: 2 }
  return rank[area] <= rank[workspace]
}

/** Resolve the concrete scope an area can read inside the current workspace. */
export function bindArea(workspace: WorkspaceInstance, global: GlobalWorkspace, scope: WorkspaceScope = 'global'): AreaBinding | undefined {
  if (scope === 'global') return { scope, workspace: workspace.scope === 'global' ? workspace : global }
  if (workspace.scope === 'global') return
  const { resource } = workspace
  if (scope === 'folder') {
    const folder = resource.kind === 'folder' ? resource : resource.folder
    if (folder) return { scope, resource: folder }
  }
  if (scope === 'file' && resource.kind === 'file') return { scope, resource }
}

export interface ScopeKind {
  readonly id: string
  readonly label: string
  readonly resolve: (workspace: WorkspaceInstance, global: GlobalWorkspace) => AreaBinding | undefined
}

export function bindingKind(binding: AreaBinding) {
  return binding.scope === 'extension' ? binding.kind : binding.scope
}

export const builtInScopes: readonly ScopeKind[] = [
  { id: 'global', label: 'Global', resolve: (workspace, global) => bindArea(workspace, global) },
  { id: 'folder', label: 'Folder', resolve: (workspace, global) => bindArea(workspace, global, 'folder') },
  { id: 'file', label: 'File', resolve: (workspace, global) => bindArea(workspace, global, 'file') },
]

export const scopeKinds = facet((items: readonly ScopeKind[]): ReadonlyMap<string, ScopeKind> => {
  const scopes = new Map<string, ScopeKind>()
  for (const item of items) {
    if (scopes.has(item.id)) throw new Error(`Duplicate scope kind: ${item.id}`)
    scopes.set(item.id, item)
  }
  return scopes
})

export function resolveAreaBinding(
  kind: ScopeKind | undefined, workspace: WorkspaceInstance, global: GlobalWorkspace, pin?: AreaBinding,
) {
  if (!kind) return
  const binding = pin ?? kind.resolve(workspace, global)
  return binding && bindingKind(binding) === kind.id ? binding : undefined
}

export function acceptsAreaBinding(type: AreaType | undefined, binding: AreaBinding | undefined): binding is AreaBinding {
  return !!type && !!binding && (type.matches?.(binding) ?? true)
}

export function sameBinding(left?: AreaBinding, right?: AreaBinding) {
  if (left === right) return true
  if (!left || !right) return false
  if (left.scope === 'global' && right.scope === 'global') return left.workspace.id === right.workspace.id
  if (left.scope === 'extension' && right.scope === 'extension') return left.kind === right.kind && left.key === right.key
  if ((left.scope === 'file' || left.scope === 'folder') && right.scope === left.scope) {
    return left.resource.id === right.resource.id && left.resource.fs === right.resource.fs
  }
  return false
}

export const areaTypes = facet((items: readonly AreaType[]): ReadonlyMap<string, AreaType> => {
  const types = new Map<string, AreaType>()
  for (const item of items) {
    if (types.has(item.id)) throw new Error(`Duplicate area type: ${item.id}`)
    types.set(item.id, item)
  }
  return types
})
