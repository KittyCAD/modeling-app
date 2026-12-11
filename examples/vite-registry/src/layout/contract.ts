import { facet } from '../core/architecture.ts'
import type { WorkspaceInstance, WorkspaceScope } from './model.ts'

export interface AreaType {
  readonly id: string
  readonly label: string
  readonly scope?: WorkspaceScope
  readonly mount: (host: HTMLElement, workspace: WorkspaceInstance) => void | (() => void)
}

export function allowsAreaScope(workspace: WorkspaceScope, area: WorkspaceScope = 'global') {
  const rank = { global: 0, folder: 1, file: 2 }
  return rank[area] <= rank[workspace]
}

export const areaTypes = facet((items: readonly AreaType[]): ReadonlyMap<string, AreaType> => {
  const types = new Map<string, AreaType>()
  for (const item of items) {
    if (types.has(item.id)) throw new Error(`Duplicate area type: ${item.id}`)
    types.set(item.id, item)
  }
  return types
})
