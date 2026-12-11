import { computed, signal } from '@preact/signals-core'
import type { FileOperations, Resource } from '../file-system/contract.ts'
import type { ResourceWorkspace } from '../layout/model.ts'
import type { Recents } from '../recents/model.ts'
import type { FileWorkspaceType, FolderWorkspaceType, ResourceWorkspaceService } from './contract.ts'
import { matchResource } from './matching.ts'

export function createResourceNavigation(
  definitions: () => { folders: readonly FolderWorkspaceType[]; files: readonly FileWorkspaceType[] },
  operations: () => FileOperations,
  recents: Recents,
) {
  const visits = signal<readonly ResourceWorkspace[]>([])
  const current = computed(() => visits.value.at(-1))
  let pending: AbortController | undefined

  async function resolve(resource: Resource, ascribed?: string) {
    pending?.abort()
    const controller = new AbortController()
    pending = controller
    try {
      const type = await matchResource(resource, definitions(), operations(), controller.signal, ascribed)
      if (pending !== controller) return
      if (!type) throw new Error('No workspace type matches this resource.')
      const instance: ResourceWorkspace = {
        id: crypto.randomUUID(), name: resource.name, scope: resource.kind,
        type: type.id, typeLabel: type.label, resource, root: type.layout,
      }
      recents.recordOpen(resource)
      const previous = visits.peek()
      visits.value = [...(ascribed ? previous.slice(0, -1) : previous), instance]
    } catch (error) {
      if (pending === controller) throw error
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  function cancel() {
    pending?.abort()
    pending = undefined
  }

  const service: ResourceWorkspaceService = {
    open: resolve,
    async ascribe(id) {
      const resource = current.peek()?.resource
      if (resource?.kind === 'folder') await resolve(resource, id)
    },
    back() {
      cancel()
      visits.value = visits.peek().slice(0, -1)
    },
    folderTypes: () => definitions().folders,
  }

  return {
    current,
    service,
    dispose() {
      cancel()
      visits.value = []
    },
  }
}
