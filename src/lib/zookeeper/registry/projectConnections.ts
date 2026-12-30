import { EditReceipts } from '@src/lib/zookeeper/registry/editReceipts'
import type { ClientCommandTransport } from '@src/lib/zookeeper/clientCommands'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import {
  effect,
  signal,
  untracked,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { reportRejection } from '@src/lib/trap'
import { chatBlocker } from '@src/lib/zookeeper/chatActivity'
import toast from 'react-hot-toast'
import type { ProjectWriteLocks } from '@src/lib/zookeeper/projectWriteLocks'
import type {
  createZookeeperSessionController,
  ZookeeperSessionControllerDependencies,
} from '@src/lib/zookeeper/registry/controller'

type Dependencies = Extract<
  ZookeeperSessionControllerDependencies,
  { projectHost: unknown }
>
type Binding = Pick<Dependencies, 'projectHost' | 'prepareModelReveal'> & {
  activeGroup?: () => EditorAreaGroup | undefined
}
type Inputs = Dependencies &
  Binding & {
    connectCommands?: (
      current: () => Binding | undefined,
      ownsOpening: () => boolean
    ) => ClientCommandTransport
  }
type Controller = ReturnType<typeof createZookeeperSessionController>

/** The retained opening owns writes. Only the attached presentation supplies selection and scene inputs. */
function followPresentation(
  binding: ReadonlySignal<Binding | undefined>,
  documents: Binding['projectHost']['documents']
): Binding {
  const host = () => binding.value?.projectHost
  return {
    prepareModelReveal: (id, busy) =>
      binding.peek()?.prepareModelReveal?.(id, busy),
    projectHost: {
      isDetached: () => !host() || !host()?.identity(),
      // Buffers belong to the retained opening, including between presentations.
      documents: () => (host()?.documents ?? documents)?.(),
      identity: () => host()?.identity(),
      project: () => host()?.project(),
      activeEditor: () => host()?.activeEditor(),
      activeFile: () => host()?.activeFile(),
      activeSource: () => host()?.activeSource(),
    },
  }
}

interface Connection {
  opening: object
  project: Dependencies['projectReference']
  controller: Controller
  binding: Signal<Binding | undefined>
  projectId?: string
  cloudProjectId?: string
  stop: () => void
}

/** A turn keeps its opening and write lock through the final write. Only presentation callbacks detach on navigation. */
export function createProjectConnections(
  locks: ProjectWriteLocks,
  reasoningModes?: ReadonlySignal<Dependencies['reasoningModes']>,
  notifications?: Dependencies['notifications'],
  canResumeConversation?: Dependencies['canResumeConversation']
) {
  const entries = signal(new Map<string, Connection>())
  const draining = new Map<string, Promise<void>>()
  let selections = new WeakMap<object, string | null>()
  let origins = new WeakMap<object, Map<string, string>>()
  let submittedEdits = new WeakMap<object, EditReceipts>()
  let unverifiedEdits = signal<ReadonlySet<string>>(new Set())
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
    selections = new WeakMap()
    origins = new WeakMap()
    submittedEdits = new WeakMap()
    unverifiedEdits = signal<ReadonlySet<string>>(new Set())
    for (const path of entries.peek().keys()) close(path)
  }
  function start(
    deps: Inputs,
    create: typeof createZookeeperSessionController,
    retain: () => (() => void) | Error
  ) {
    const {
      projectHost,
      activeGroup,
      prepareModelReveal,
      connectCommands,
      ...persistent
    } = deps
    const { path, cloudProjectId } = persistent.projectReference
    const binding = signal<Binding | undefined>({
      projectHost,
      activeGroup,
      prepareModelReveal,
    })
    const opening = projectHost.identity()
    if (!opening) return new Error('The project opening has closed')
    const lease = locks.acquire(path)
    if (lease instanceof Error) return lease
    const release = retain()
    if (release instanceof Error) {
      lease.release()
      return release
    }
    let controller: Controller
    let clientCommands: ClientCommandTransport | undefined
    try {
      clientCommands = connectCommands?.(
        () => binding.value,
        () => entries.peek().get(path)?.binding === binding
      )
      // Returning to a retained opening may create a new controller.
      const editReceipts =
        submittedEdits.get(opening) ?? new EditReceipts(unverifiedEdits)
      submittedEdits.set(opening, editReceipts)
      controller = create({
        ...persistent,
        editReceipts,
        resumeConversationId: selections.get(opening),
        reasoningModes: reasoningModes?.peek(),
        notifications,
        canResumeConversation,
        // The socket can outlive a Tab. Commands resolve the attached host on each request.
        clientCommands,
        ...followPresentation(binding, projectHost.documents),
      })
    } catch (error) {
      release()
      lease.release()
      return error instanceof Error ? error : new Error(String(error))
    }
    const stopWatching = effect(() => {
      const busy = controller.hasPendingWork.value
      // Another chat can reuse this connection immediately after a reply.
      // Remember the tab while the prompt still belongs to the selected chat.
      const selected = controller.currentConversationId.value
      if (
        !busy &&
        selected &&
        controller.conversationIds.value.includes(selected)
      ) {
        const tab = untracked(() => controller.originTabId)
        if (tab) {
          const chats = origins.get(opening) ?? new Map<string, string>()
          chats.set(selected, tab)
          origins.set(opening, chats)
        }
      }
      if (binding.value) return
      clientCommands?.detach?.()
      // Failed preparation stops work but the queue still owns the prompt
      // and its attachments until the user can retry or remove it.
      if (busy || controller.queue.value.length) return
      // A turn can finish and dispatch a queued prompt in the same update.
      queueMicrotask(() => {
        if (
          !binding.peek() &&
          !controller.hasPendingWork.peek() &&
          !controller.queue.peek().length &&
          entries.peek().get(path)?.controller === controller
        ) {
          const id = controller.currentConversationId.peek()
          const history = controller.conversationIds.peek()
          const pending = controller.unsavedSelection
          // A fresh socket has an ID before its first prompt. Only a saved
          // conversation can replace the explicit draft on return.
          if (id && history.includes(id)) selections.set(opening, id)
          else if (pending !== undefined) selections.set(opening, pending)
          // An ID shown while returning is provisional until history loads.
          else if (
            !controller.awaitingHistorySelection &&
            (id ||
              history.length ||
              persistent.initialConversationId !== undefined)
          )
            selections.delete(opening)
          close(path)
        }
      })
    })
    const entry: Connection = {
      opening,
      project: persistent.projectReference,
      controller,
      binding,
      projectId: persistent.projectId,
      cloudProjectId,
      stop() {
        stopWatching()
        clientCommands?.endTurn?.()
        binding.value = undefined
        const disposal = controller.dispose().finally(() => {
          release()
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
    projects: () =>
      Array.from(entries.value.values(), ({ project }) => project),
    forPath: (path: string) => entries.value.get(path)?.controller,
    originTabId: (opening: object, conversation: string) =>
      origins.get(opening)?.get(conversation),
    updateToken(token: string) {
      for (const entry of entries.peek().values())
        entry.controller.updateAuthToken(token)
    },
    close,
    clear,
    async connect(
      deps: Inputs,
      create: typeof createZookeeperSessionController,
      lifetime: AbortSignal,
      retain: () => (() => void) | Error
    ) {
      const current = generation
      const opening = deps.projectHost.identity()
      if (disposed || lifetime.aborted || !opening) return
      const { path, cloudProjectId } = deps.projectReference
      const existing = entries.peek().get(path)
      if (
        existing &&
        (existing.opening !== opening ||
          existing.cloudProjectId !== cloudProjectId ||
          (existing.projectId &&
            deps.projectId &&
            existing.projectId !== deps.projectId))
      )
        close(path)
      // The view can detach while the previous connection or write lease
      // drains. Keep its explicit choice with this opening across that gap.
      if (!entries.peek().has(path) && deps.initialConversationId !== undefined)
        selections.set(opening, deps.initialConversationId)
      const pending = draining.get(path)
      if (pending) await pending.catch(reportRejection)
      // A Home-card prompt owns the write lease until its last turn drains.
      if (!entries.peek().has(path)) await locks.whenAvailable(path)
      if (
        current !== generation ||
        lifetime.aborted ||
        deps.projectHost.identity() !== opening
      )
        return
      const retained = entries.peek().get(path)
      const entry = retained ?? start(deps, create, retain)
      if (entry instanceof Error) return Promise.reject(entry)
      const binding = {
        projectHost: deps.projectHost,
        activeGroup: deps.activeGroup,
        prepareModelReveal: deps.prepareModelReveal,
      }
      entry.binding.value = binding
      lifetime.addEventListener(
        'abort',
        () => {
          if (entry.binding.peek() === binding) entry.binding.value = undefined
        },
        { once: true }
      )
      // A prompt can arrive after selection, before this presentation attaches.
      const requested = deps.initialConversationId
      if (retained && requested !== undefined) {
        const controller = retained.controller
        // Back displays the remembered ID while history and the automatic
        // access check are pending. A click is still an explicit selection.
        if (
          !controller.awaitingHistorySelection &&
          !controller.conversationLookupFailed.peek() &&
          requested === controller.currentConversationId.peek()
        )
          return controller
        const reason = chatBlocker(controller)
        if (reason) toast(reason, { id: 'zookeeper-new-chat' })
        else if (requested === null) await controller.startConversation()
        else await controller.openConversation(requested)
      }
      return entry.controller
    },
    async dispose() {
      disposed = true
      clear()
      await Promise.all(draining.values())
    },
  }
}
