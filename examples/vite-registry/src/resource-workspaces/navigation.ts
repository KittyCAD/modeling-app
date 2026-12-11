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

      let target = resource
      let type = await classify(target, ascribed)
      if (resource.kind === 'folder' && ascribed === undefined && 'entrypoint' in type && type.entrypoint) {
        const path = await type.entrypoint(folderContext(resource, filesystem, signal))
        if (path) {
          target = fileInFolder(filesystem, resource, path)
          type = await classify(target)
        }
      }
      if (pending !== controller) return

      const { instances } = state.peek()
      const existingTarget = instances.find((item) => item.resource.kind === target.kind && item.resource.id === target.id)
      if (existingTarget && ascribed === undefined) {
        state.value = { instances, active: existingTarget.id }
        return
      }

      const instance: ResourceWorkspace = {
        id: existingTarget?.id ?? crypto.randomUUID(), name: target.name, scope: target.kind,
        type: type.id, typeLabel: type.label, resource: target, root: layoutFor(target, type.layout),
      }
      if (resource.kind === 'folder' && resource.origin === 'zoo-cloud') {
        recents.recordOpen({ id: resource.id, name: resource.name, kind: 'cloud-project' })
      }
      if (target.kind !== 'folder' || target.origin !== 'zoo-cloud') recents.recordOpen(target)
      state.value = {
        instances: existingTarget
          ? instances.map((item) => item === existingTarget ? instance : item)
          : [...instances, instance],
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
    editLayout(id: string, update: (root: LayoutNode) => LayoutNode | undefined) {
      const { instances, active } = state.peek()
      const instance = instances.find((item) => item.id === id)
      if (!instance) return
      const root = update(instance.root)
      if (root && root !== instance.root) {
        state.value = { active, instances: instances.map((item) => item === instance ? { ...item, root } : item) }
      }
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
