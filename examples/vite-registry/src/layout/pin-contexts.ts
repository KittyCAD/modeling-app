import { computed, effect, signal, untracked } from '@preact/signals-core'
import type { AuthService } from '../auth/contract.ts'
import { openCloudProject } from '../cloud-libraries/project-files.ts'
import type { FileOperations, FolderResource } from '../file-system/contract.ts'
import type { AreaBinding } from './contract.ts'
import type { GlobalWorkspace, WorkspaceInstance } from './model.ts'
import type { AreaPin, CloudAccount, PinReference } from './pin-reference.ts'

export function signedInCloudAccount(auth: AuthService, environment: string): CloudAccount | undefined {
  const state = auth.state.value
  if (state.status === 'signed-in' && state.identity.provider === 'zoo') {
    return { accountId: state.identity.id, environment }
  }
}

type CloudPin = Extract<PinReference, { source: 'cloud' }>

export async function locateCloudBinding(
  root: FolderResource, reference: CloudPin, operations: FileOperations, signal: AbortSignal,
): Promise<AreaBinding | undefined> {
  let folder = root
  for (const [index, segment] of reference.path.entries()) {
    signal.throwIfAborted()
    const kind = index === reference.path.length - 1 ? reference.scope : 'folder'
    const entry = (await operations.list(folder, [], signal)).find((item) => item.kind === kind && item.name === segment)
    if (!entry) return
    const child = operations.child(folder, entry)
    if (child.kind === 'file') return { scope: 'file', resource: { ...child, folder: root } }
    folder = child
  }
  if (reference.scope === 'folder') return { scope: 'folder', resource: folder }
}

export function createPinContexts(auth: AuthService, environment: string, operations: () => FileOperations) {
  const account = computed(() => signedInCloudAccount(auth, environment))
  let lifetime = new AbortController()
  const projects = new Map<string, Promise<FolderResource>>()
  const results = signal(new Map<string, AreaBinding | null>())
  const pending = new Set<string>()

  function reset() {
    lifetime.abort()
    lifetime = new AbortController()
    pending.clear()
    projects.clear()
    results.value = new Map()
  }
  const stop = effect(() => {
    account.value
    untracked(reset)
  })

  function owns(reference: CloudAccount) {
    const current = account.value
    return current?.accountId === reference.accountId && current.environment === reference.environment
  }

  function cloud(reference: CloudPin, workspace?: WorkspaceInstance) {
    const key = JSON.stringify([reference.projectId, reference.scope, reference.path])
    const existing = results.value.get(key)
    if (existing !== undefined) return { binding: existing ?? undefined, loading: false, visibleName: reference.name }
    if (!pending.has(key)) {
      pending.add(key)
      const { signal } = lifetime
      queueMicrotask(() => {
        if (signal.aborted) return
        let project = projects.get(reference.projectId)
        if (!project) {
          const resource = workspace && workspace.scope !== 'global' ? workspace.resource : undefined
          const parent = resource?.kind === 'file' ? resource.folder : resource
          const root = parent?.projectRoot ?? parent
          project = root?.id === `cloud-project:${reference.projectId}`
            ? Promise.resolve(root) : openCloudProject(auth, { id: reference.projectId }, signal)
          projects.set(reference.projectId, project)
        }
        void project.then((root) => locateCloudBinding(root, reference, operations(), signal))
          .catch(() => undefined)
          .then((binding) => {
            if (signal.aborted) return
            pending.delete(key)
            results.value = new Map(results.peek()).set(key, binding ?? null)
          })
      })
    }
    return { loading: true, visibleName: reference.name }
  }

  return {
    account,
    resolve(pin: AreaPin | undefined, globals: readonly GlobalWorkspace[], workspace?: WorkspaceInstance): {
      binding?: AreaBinding; loading?: boolean; visibleName?: string
    } {
      if (!pin) return {}
      const { reference, binding } = pin
      if (reference?.source === 'cloud') {
        if (!owns(reference)) return {}
        if (binding) return { binding }
        return cloud(reference, workspace)
      }
      if (reference?.source === 'global') {
        const workspace = globals.find(({ id }) => id === reference.workspaceId)
        return { binding: workspace ? { scope: 'global', workspace } : undefined, visibleName: reference.name }
      }
      if ((binding?.scope === 'file' || binding?.scope === 'folder') && binding.resource.origin === 'zoo-cloud' && !account.value) return {}
      return { binding, visibleName: reference?.name }
    },
    dispose() {
      stop()
      reset()
    },
  }
}

export type PinContexts = ReturnType<typeof createPinContexts>
