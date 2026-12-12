import { computed, signal } from '@preact/signals-core'
import type { FileOperations, Resource } from '../file-system/contract.ts'
import { fileInFolder } from '../file-system/extension.ts'
import { cloudReference } from '../layout/pin-reference.ts'
import type { CloudAccount } from '../layout/pin-reference.ts'
import type { ResourceLayouts } from '../layout/resource-layouts.ts'
import { clearCloudPins } from '../layout/model.ts'
import type { LayoutNode, ResourceWorkspace, WorkspaceInstance } from '../layout/model.ts'
import type { Recents } from '../recents/model.ts'
import type { FileWorkspaceType, FolderWorkspaceType, ResourceWorkspaceService } from './contract.ts'
import { folderContext, matchResource } from './matching.ts'

interface OpenWorkspaces {
  readonly instances: readonly WorkspaceInstance[]
  readonly active?: string
}

function layoutFor(resource: Resource, root: LayoutNode, previous?: LayoutNode): LayoutNode {
  const folderOnly = previous?.kind === 'area' && previous.areaType === 'folder-browser'
  if (resource.kind !== 'file' || !resource.folder || (previous && !folderOnly)) return previous ?? root
  return {
    kind: 'split', id: crypto.randomUUID(), orientation: 'horizontal', ratio: .28,
    first: previous ?? { kind: 'area', id: crypto.randomUUID(), areaType: 'folder-browser' },
    second: root,
  }
}

export function createResourceNavigation(
  definitions: () => { folders: readonly FolderWorkspaceType[]; files: readonly FileWorkspaceType[] },
  operations: () => FileOperations,
  recents: Recents,
  layouts?: ResourceLayouts,
  cloudAccount: () => CloudAccount | undefined = () => undefined,
) {
  const state = signal<OpenWorkspaces>({ instances: [] })
  const current = computed(() => state.value.instances.find(({ id }) => id === state.value.active))
  let pending: AbortController | undefined

  function cancel() {
    pending?.abort()
    pending = undefined
  }

  function boundResource(instance: WorkspaceInstance) {
    return instance.scope === 'global' ? undefined : instance.resource
  }

  async function openFrom(
    load: (signal: AbortSignal) => Resource | Promise<Resource>,
    { ascribed, replace }: { ascribed?: string; replace?: string } = {},
  ) {
    cancel()
    const controller = new AbortController()
    const { signal } = controller
    pending = controller
    try {
      const loaded = await load(signal)
      if (pending !== controller) return
      const existing = state.peek().instances.map(boundResource).find((resource) =>
        resource?.kind === loaded.kind && resource.id === loaded.id)
      const resource = replace === undefined ? existing ?? loaded : loaded
      const filesystem = operations()
      const available = definitions()

      async function classify(candidate: Resource, requested?: string) {
        const type = await matchResource(candidate, available, filesystem, signal, requested)
        if (!type) throw new Error('No workspace type matches this resource.')
        return type
      }

      let target = resource
      let type = await classify(target, ascribed)
      if (resource.kind === 'folder' && replace === undefined && ascribed === undefined && 'entrypoint' in type && type.entrypoint) {
        const path = await type.entrypoint(folderContext(resource, filesystem, signal))
        if (path) {
          target = fileInFolder(filesystem, resource, path)
          type = await classify(target)
        }
      }
      if (pending !== controller) return

      const { instances } = state.peek()
      const existingTarget = replace === undefined ? instances.find((item) => {
        const resource = boundResource(item)
        return resource?.kind === target.kind && resource.id === target.id
      }) : instances.find((item) => item.id === replace)
      if (replace !== undefined && !existingTarget) return
      const oldResource = existingTarget && boundResource(existingTarget)
      const account = cloudAccount()
      function recordOpened(item: Resource) {
        if (item.origin !== 'zoo-cloud') {
          recents.recordOpen(item, item)
          return
        }
        const cloud = cloudReference(item, account)
        if (cloud) recents.recordOpen({
          id: item.id, name: item.name, kind: item.kind === 'folder' && !item.path.length ? 'cloud-project' : item.kind, cloud,
        })
      }
      if (target !== resource) recordOpened(resource)
      recordOpened(target)
      if (existingTarget && ascribed === undefined && oldResource?.kind === target.kind && oldResource.id === target.id) {
        state.value = { instances, active: existingTarget.id }
        return
      }

      const restored = replace === undefined ? layouts?.read(target) : undefined
      const root = restored ?? layoutFor(target, type.layout, replace && !ascribed ? existingTarget?.root : undefined)
      const instance: ResourceWorkspace = {
        id: existingTarget?.id ?? crypto.randomUUID(), name: target.name, scope: target.kind,
        type: type.id, typeLabel: type.label, resource: target, root,
      }
      if (replace !== undefined) layouts?.write(target, root)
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
      const instance = current.peek()
      if (instance?.scope === 'folder') await openFrom(() => instance.resource, { ascribed: id, replace: instance.id })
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
    rebind(id: string, resource: Resource) {
      return openFrom(() => resource, { replace: id })
    },
    async clearBinding(id: string) {
      const { instances } = state.peek()
      const item = instances.find((instance) => instance.id === id)
      if (!item || item.scope === 'global') return
      const parent = item.resource.kind === 'file' ? item.resource.folder : undefined
      if (parent) {
        await openFrom(() => parent, { replace: id })
        return
      }
      cancel()
      const global: WorkspaceInstance = { id, name: 'Workspace', scope: 'global', root: item.root }
      state.value = { instances: instances.map((instance) => instance === item ? global : instance), active: id }
    },
    editLayout(id: string, update: (root: LayoutNode) => LayoutNode | undefined) {
      const { instances, active } = state.peek()
      const instance = instances.find((item) => item.id === id)
      if (!instance) return
      const root = update(instance.root)
      if (root && root !== instance.root) {
        if (instance.scope !== 'global') layouts?.write(instance.resource, root)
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
      const remaining = instances.filter((instance) => boundResource(instance)?.origin !== 'zoo-cloud').map((instance) => {
        const root = clearCloudPins(instance.root)
        return root === instance.root ? instance : { ...instance, root }
      })
      state.value = { instances: remaining, active: remaining.some(({ id }) => id === active) ? active : undefined }
    },
    dispose() {
      cancel()
      state.value = { instances: [] }
    },
  }
}
