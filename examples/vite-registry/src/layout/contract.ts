import { facet } from '../core/architecture.ts'
import type { FileResource, FolderResource } from '../file-system/contract.ts'
import type { GlobalWorkspace, WorkspaceInstance, WorkspaceScope } from './model.ts'

export type AreaBinding =
  | { readonly scope: 'global'; readonly workspace: GlobalWorkspace }
  | { readonly scope: 'folder'; readonly resource: FolderResource }
  | { readonly scope: 'file'; readonly resource: FileResource }

export interface AreaContext {
  readonly workspace: WorkspaceInstance
  readonly binding: AreaBinding
}

export interface AreaType {
  readonly id: string
  readonly label: string
  readonly icon?: () => HTMLElement | SVGElement
  readonly scope?: WorkspaceScope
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

export const areaTypes = facet((items: readonly AreaType[]): ReadonlyMap<string, AreaType> => {
  const types = new Map<string, AreaType>()
  for (const item of items) {
    if (types.has(item.id)) throw new Error(`Duplicate area type: ${item.id}`)
    types.set(item.id, item)
  }
  return types
})
