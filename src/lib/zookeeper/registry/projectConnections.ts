import {
  effect,
  signal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { reportRejection } from '@src/lib/trap'
import type { ProjectWriteLocks } from '@src/lib/zookeeper/projectWriteLocks'
import type {
  createZookeeperSessionController,
  ZookeeperSessionControllerDependencies,
} from '@src/lib/zookeeper/registry/controller'

type Dependencies = Extract<
  ZookeeperSessionControllerDependencies,
  { projectHost: unknown }
>
type Binding = Pick<Dependencies, 'projectHost' | 'session'>
type Controller = ReturnType<typeof createZookeeperSessionController>

/** Only an attached opening can supply an editor or refresh the visible project.
 * The controller keeps its own project reference and storage access between openings. */
function followOpening(binding: ReadonlySignal<Binding | undefined>): Binding {
  const host = () => binding.value?.projectHost
  return {
    projectHost: {
      identity: () => host()?.identity(),
      project: () => host()?.project(),
      activeEditor: () => host()?.activeEditor(),
      activeFile: () => host()?.activeFile(),
      activeSource: () => host()?.activeSource(),
      reloadFiles: async (current) => host()?.reloadFiles(current),
    },
    session: {
      refreshProject: async () => binding.value?.session.refreshProject(),
    },
  }
}

interface Connection {
  controller: Controller
  binding: Signal<Binding | undefined>
  projectId?: string
  cloudProjectId?: string
  stop: () => void
}

/** The registry owns running turns. A route borrows the controller until its opening closes. */
export function createProjectConnections(locks: ProjectWriteLocks) {
  const entries = signal(new Map<string, Connection>())
  const draining = new Map<string, Promise<void>>()
  let disposed = false
  let generation = 0
  function close(path: string) {
    const entry = entries.peek().get(path)
    if (!entry) return
    const remaining = new Map(entries.peek())
    remaining.delete(path)
    entries.value = remaining
    entry.stop()
  }
  function clear() {
    generation++
    for (const path of entries.peek().keys()) close(path)
  }
  function start(
    deps: Dependencies,
    create: typeof createZookeeperSessionController
  ) {
    const { projectHost, session, ...persistent } = deps
    const { path, cloudProjectId } = persistent.projectReference
    const binding = signal<Binding | undefined>({ projectHost, session })
    const lease = locks.acquire(path)
    if (lease instanceof Error) return lease
    let controller: Controller
    try {
      controller = create({ ...persistent, ...followOpening(binding) })
    } catch (error) {
      lease.release()
      return error instanceof Error ? error : new Error(String(error))
    }
    const stopWatching = effect(() => {
      if (binding.value || controller.hasPendingWork.value) return
      // A turn can finish and dispatch a queued prompt in the same update.
      queueMicrotask(() => {
        if (
          !binding.peek() &&
          !controller.hasPendingWork.peek() &&
          entries.peek().get(path)?.controller === controller
        )
          close(path)
      })
    })
    const entry: Connection = {
      controller,
      binding,
      projectId: persistent.projectId,
      cloudProjectId,
      stop() {
        stopWatching()
        binding.value = undefined
        const disposal = controller.dispose().finally(() => {
          lease.release()
          draining.delete(path)
        })
        draining.set(path, disposal)
        void disposal.catch(reportRejection)
      },
    }
    entries.value = new Map(entries.peek()).set(path, entry)
    return entry
  }
  return {
    forPath: (path: string) => entries.value.get(path)?.controller,
    updateToken(token: string) {
      for (const entry of entries.peek().values())
        entry.controller.updateAuthToken(token)
    },
    close,
    clear,
    async connect(
      deps: Dependencies,
      create: typeof createZookeeperSessionController,
      lifetime: AbortSignal
    ) {
      const current = generation
      if (disposed || lifetime.aborted || !deps.projectHost.identity()) return
      const { path, cloudProjectId } = deps.projectReference
      const existing = entries.peek().get(path)
      if (
        existing &&
        (existing.cloudProjectId !== cloudProjectId ||
          (existing.projectId &&
            deps.projectId &&
            existing.projectId !== deps.projectId))
      )
        close(path)
      const pending = draining.get(path)
      if (pending) await pending.catch(reportRejection)
      // A Home-card prompt owns the write lease until its last turn drains.
      if (!entries.peek().has(path)) await locks.whenAvailable(path)
      if (
        current !== generation ||
        lifetime.aborted ||
        !deps.projectHost.identity()
      )
        return
      const entry = entries.peek().get(path) ?? start(deps, create)
      if (entry instanceof Error) return Promise.reject(entry)
      const binding = { projectHost: deps.projectHost, session: deps.session }
      entry.binding.value = binding
      lifetime.addEventListener(
        'abort',
        () => {
          if (entry.binding.peek() === binding) entry.binding.value = undefined
        },
        { once: true }
      )
      return entry.controller
    },
    async dispose() {
      disposed = true
      clear()
      await Promise.all(draining.values())
    },
  }
}
