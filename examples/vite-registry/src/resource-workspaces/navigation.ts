import { computed, signal } from '@preact/signals-core'
import type { FileOperations, Resource } from '../file-system/contract.ts'
import type { ResourceWorkspace } from '../layout/model.ts'
import type { Recents } from '../recents/model.ts'
import type { FileWorkspaceType, FolderWorkspaceType, ResourceWorkspaceService } from './contract.ts'
import { matchResource } from './matching.ts'

interface OpenWorkspaces {
  readonly instances: readonly ResourceWorkspace[]
  readonly active?: string
}

export function createResourceNavigation(
  definitions: () => { folders: readonly FolderWorkspaceType[]; files: readonly FileWorkspaceType[] },
  operations: () => FileOperations,
  recents: Recents,
) {
  const state = signal<OpenWorkspaces>({ instances: [] })
  const current = computed(() => state.value.instances.find(({ id }) => id === state.value.active))
  let pending: AbortController | undefined

  function cancel() {
    pending?.abort()
    pending = undefined
  }

  async function openFrom(load: (signal: AbortSignal) => Resource | Promise<Resource>, ascribed?: string) {
    cancel()
    const controller = new AbortController()
    pending = controller
    try {
      const resource = await load(controller.signal)
      if (pending !== controller) return
      const { instances } = state.peek()
      const existing = instances.find((item) => item.resource.kind === resource.kind && item.resource.id === resource.id)
      if (existing && ascribed === undefined) {
        state.value = { instances, active: existing.id }
        return
      }
      const type = await matchResource(resource, definitions(), operations(), controller.signal, ascribed)
      if (pending !== controller) return
      if (!type) throw new Error('No workspace type matches this resource.')
      const instance: ResourceWorkspace = {
        id: existing?.id ?? crypto.randomUUID(), name: resource.name, scope: resource.kind,
        type: type.id, typeLabel: type.label, resource, root: type.layout,
      }
      recents.recordOpen(resource.origin === 'zoo-cloud' && resource.path.length === 0
        ? { id: resource.id, name: resource.name, kind: 'cloud-project' }
        : resource)
      state.value = {
        instances: existing ? instances.map((item) => item === existing ? instance : item) : [...instances, instance],
        active: instance.id,
      }
    } catch (error) {
      if (pending === controller) throw error
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  const service: ResourceWorkspaceService = {
    open(resource) { return openFrom(() => resource) },
    openFrom,
    async ascribe(id) {
      const resource = current.peek()?.resource
      if (resource?.kind === 'folder') await openFrom(() => resource, id)
    },
    folderTypes: () => definitions().folders,
  }

  return {
    current,
    instances: computed(() => state.value.instances),
    service,
    select(id?: string) {
      cancel()
      const { instances } = state.peek()
      if (!id || instances.some((instance) => instance.id === id)) state.value = { instances, active: id }
    },
    close(id: string) {
      const { instances, active } = state.peek()
      const index = instances.findIndex((instance) => instance.id === id)
      if (index < 0) return
      if (active === id) cancel()
      const remaining = instances.filter((instance) => instance.id !== id)
      state.value = { instances: remaining, active: active === id ? (remaining[index - 1] ?? remaining[0])?.id : active }
    },
    closeCloud() {
      cancel()
      const { instances, active } = state.peek()
      const remaining = instances.filter(({ resource }) => resource.origin !== 'zoo-cloud')
      state.value = { instances: remaining, active: remaining.some(({ id }) => id === active) ? active : undefined }
    },
    dispose() {
      cancel()
      state.value = { instances: [] }
    },
  }
}
