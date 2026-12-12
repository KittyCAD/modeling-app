import type { Resource } from '../file-system/contract.ts'
import { parseLayoutNode } from './catalog.ts'
import type { LayoutNode } from './model.ts'
import { cloudReference, serializeLayout } from './pin-reference.ts'
import type { CloudAccount } from './pin-reference.ts'

export interface ResourceLayouts {
  read(resource: Resource): LayoutNode | undefined
  write(resource: Resource, root: LayoutNode): void
}

export function createResourceLayouts(
  account: () => CloudAccount | undefined,
  storage = {
    getItem(key: string) { return localStorage.getItem(key) },
    setItem(key: string, value: string) { localStorage.setItem(key, value) },
  },
): ResourceLayouts {
  function key(resource: Resource) {
    const reference = cloudReference(resource, account())
    if (!reference) return
    const { accountId, environment, projectId, path, scope } = reference
    return `plankton.workspaces.resource.v1:${JSON.stringify([environment, accountId, projectId, scope, path])}`
  }
  return {
    read(resource) {
      const id = key(resource)
      if (!id) return
      try {
        const value = storage.getItem(id)
        return value ? parseLayoutNode(JSON.parse(value)) : undefined
      } catch { return undefined }
    },
    write(resource, root) {
      const id = key(resource)
      if (!id) return
      storage.setItem(id, JSON.stringify(root, serializeLayout))
    },
  }
}
