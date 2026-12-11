import { computed, signal } from '@preact/signals-core'
import type { FileOperations, Resource } from '../file-system/contract.ts'
import { fileInFolder } from '../file-system/extension.ts'
import type { LayoutNode, ResourceWorkspace } from '../layout/model.ts'
import type { Recents } from '../recents/model.ts'
import type { FileWorkspaceType, FolderWorkspaceType, ResourceWorkspaceService } from './contract.ts'
import { folderContext, matchResource } from './matching.ts'

interface OpenWorkspaces {
  readonly instances: readonly ResourceWorkspace[]
  readonly active?: string
}

function layoutFor(resource: Resource, root: LayoutNode): LayoutNode {
  if (resource.kind !== 'file' || !resource.folder) return root
  return {
    kind: 'split', id: crypto.randomUUID(), orientation: 'horizontal', ratio: .28,
    first: { kind: 'area', id: crypto.randomUUID(), areaType: 'folder-browser' },
    second: root,
  }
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
    const { signal } = controller
    pending = controller
    try {
      const loaded = await load(signal)
      if (pending !== controller) return
      const existing = state.peek().instances.find(({ resource }) => resource.kind === loaded.kind && resource.id === loaded.id)
      const resource = existing?.resource ?? loaded
      const filesystem = operations()
      const available = definitions()

      async function classify(candidate: Resource, requested?: string) {
        const type = await matchResource(candidate, available, filesystem, signal, requested)
        if (!type) throw new Error('No workspace type matches this resource.')
        return type
      }

      const type = await classify(resource, ascribed)
      const opening = [{ resource, type }]
      if (resource.kind === 'folder' && ascribed === undefined && 'entrypoint' in type && type.entrypoint) {
        const path = await type.entrypoint(folderContext(resource, filesystem, signal))
        if (path) {
          const file = fileInFolder(filesystem, resource, path)
          opening.push({ resource: file, type: await classify(file) })
        }
      }
      if (pending !== controller) return

      const instances = [...state.peek().instances]
      let active: string | undefined
      for (const { resource, type } of opening) {
        const index = instances.findIndex((item) => item.resource.kind === resource.kind && item.resource.id === resource.id)
        const existing = instances[index]
        if (existing && ascribed === undefined) {
          active = existing.id
          continue
        }
        const instance: ResourceWorkspace = {
          id: existing?.id ?? crypto.randomUUID(), name: resource.name, scope: resource.kind,
          type: type.id, typeLabel: type.label, resource, root: layoutFor(resource, type.layout),
        }
        recents.recordOpen(resource.kind === 'folder' && resource.origin === 'zoo-cloud'
          ? { id: resource.id, name: resource.name, kind: 'cloud-project' }
          : resource)
        if (existing) instances[index] = instance
        else instances.push(instance)
        active = instance.id
      }
      state.value = { instances, active }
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
