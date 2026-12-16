import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { NIL as uuidNIL } from 'uuid'
import {
  computed,
  effect,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import { useApp } from '@src/lib/boot'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectPaneData } from '@src/lib/projectSession/next/ProjectFilesPane'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { reportRejection, isErr } from '@src/lib/trap'
import { ZookeeperSelectionModel } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperPane } from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import {
  createZookeeperSessionController,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { useContext, useEffect } from 'react'

const pendingDisposals = new Map<string, Promise<void>>()
const emptySelection = { graphSelections: [], otherSelections: [] }

/** Keep the chat connected for the project opening, including while its pane is closed. */
export function ProjectZookeeperConnection({
  opening,
  activeGroup,
  inputs,
  output,
}: {
  activeGroup: ReadonlySignal<EditorAreaGroup | undefined>
  inputs: Pick<
    ProjectShellInputs,
    | 'projectClientCommands'
    | 'auth'
    | 'billing'
    | 'files'
    | 'projectOperations'
    | 'projects'
    | 'settings'
    | 'storage'
  >
  opening: OpenProjectSession
  output: Signal<ZookeeperSessionController | undefined>
}) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const { registry } = useApp()
  const homePrompts = registry.optional(homeComposerPrompts)
  const model = chat?.model
  const editor = chat?.editor
  const commands = inputs.projectClientCommands.value
  const projects = inputs.projects.value
  const auth = inputs.auth.value
  const billing = inputs.billing.value
  const files = inputs.files.value
  const projectOperations = inputs.projectOperations.value
  const settings = inputs.settings.value
  const loggedIn = auth?.isLoggedIn.value
  const readOnly = !opening.project.value.metadata.readWriteAccess
  useEffect(() => {
    if (
      !auth ||
      !loggedIn ||
      !billing ||
      !files ||
      !projectOperations ||
      readOnly
    )
      return
    const path = opening.project.peek().contents.path
    const project = computed(() => {
      if (projects.currentSession.value !== opening || opening.signal.aborted)
        return
      const projectId = settings.current.value.meta.id.current
      return {
        ...projectPaneData(opening, projects.listFiles()),
        projectId: projectId === uuidNIL ? undefined : projectId,
      }
    })
    const currentModel = () => {
      const current = model?.value
      return project.value && current && !current.signal.aborted
        ? current.model
        : undefined
    }
    let active = true
    let controller: ZookeeperSessionController | undefined
    let removeAuthObserver: (() => void) | undefined
    const stop = () => {
      if (!active) return
      active = false
      removeAuthObserver?.()
      if (!controller) return
      if (output.peek() === controller) output.value = undefined
      const disposal = controller.dispose()
      pendingDisposals.set(path, disposal)
      void disposal.catch(reportRejection).finally(() => {
        if (pendingDisposals.get(path) === disposal)
          pendingDisposals.delete(path)
      })
    }
    opening.signal.addEventListener('abort', stop, { once: true })
    void (async () => {
      await pendingDisposals.get(path)?.catch(reportRejection)
      if (!active || !project.peek()) return
      const refreshProject = async () => {
        if (!project.peek()) return
        const contents = await getProjectContents(files, path, opening.signal)
        if (!project.peek()) return
        const error = projects.updateProject(opening, {
          ...opening.project.peek(),
          contents,
        })
        if (isErr(error)) return Promise.reject(error)
        return project.peek()
      }
      const projectReference = project.peek()
      if (!projectReference) return
      controller = createZookeeperSessionController({
        apiToken: auth.token.peek() ?? '',
        billing,
        conversationStore: makeProjectZookeeperConversationStore(
          files,
          path,
          getEnvironmentNameFromEnv(env())
        ),
        fileOperations: files,
        projectId: project.peek()?.projectId,
        projectReference,
        projectOperations,
        session: { refreshProject },
        clientCommands: commands?.connect({
          opening,
          activeGroup: () => activeGroup.peek(),
          isCurrent: () => active && !!project.peek() && auth.isLoggedIn.peek(),
          getApiToken: () => auth.token.peek() ?? '',
          confirm: (message) => window.confirm(message),
        }),
        projectHost: {
          identity: () => (project.value ? opening : undefined),
          project: () => project.value,
          activeEditor: currentModel,
          activeSource: () => {
            const active = editor?.value
            const path = active?.src.value
            const file =
              path && projects.listFiles().find((entry) => entry.path === path)
            return project.value && active && file
              ? { file, code: active.contents.value }
              : undefined
          },
          activeFile: () => {
            const path = currentModel()?.path
            return projects.listFiles().find((entry) => entry.path === path)
          },
          reloadFiles: async (isCurrent) => {
            if (isCurrent()) await refreshProject()
          },
        },
        refreshCloudStorage: async (isCurrent, revision) => {
          const storage = inputs.storage.value
            .map((resolve) => resolve(path))
            .find(Boolean)
          if (!storage)
            return Promise.reject(
              new Error('The project storage is unavailable')
            )
          await storage.refresh(isCurrent, revision)
        },
      })
      const sessionController = controller
      removeAuthObserver = effect(() =>
        sessionController.updateAuthToken(auth.token.value ?? '')
      )
      const prompt = homePrompts?.take(path)
      if (prompt)
        controller.sendOrQueue(prompt.text, prompt.mode, prompt.attachments)
      output.value = controller
    })().catch(reportRejection)
    return () => {
      opening.signal.removeEventListener('abort', stop)
      stop()
    }
  }, [
    activeGroup,
    commands,
    auth,
    billing,
    editor,
    files,
    loggedIn,
    homePrompts,
    model,
    opening,
    output,
    projectOperations,
    projects,
    readOnly,
    inputs.storage,
    settings,
  ])
  return null
}

export function ProjectZookeeperPane({
  autoFocus = false,
  onCommand,
}: {
  autoFocus?: boolean
  onCommand?: () => void
}) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const opening = chat?.opening
  const loggedIn = chat?.auth.value?.isLoggedIn.value
  const model = chat?.model.value
  const selections = model?.selection.value ?? emptySelection
  const controller = chat?.controller.value
  const project = opening?.project.value
  if (project && !project.metadata.readWriteAccess)
    return <ZookeeperPane onCopy={chat?.editableCopy(project.contents.path)} />
  if (!controller || !chat)
    return (
      <p role="status" className="p-3">
        {loggedIn ? 'Starting Zookeeper…' : 'Sign in to use Zookeeper'}
      </p>
    )
  return (
    <ZookeeperSelectionModel.Provider value={model?.model}>
      <ZookeeperPane
        controller={controller}
        composer={{ autoFocus, onCommand }}
        renderFrame={autoFocus ? (_menu, content) => content : undefined}
        userAvatarSrc={chat.auth.value?.user.value?.image}
        zookeeperMode={chat.settings.value.current.value.app.zookeeperMode}
        onMlCopilotModeChange={(mode) =>
          chat.settings.value.send({
            type: 'set.app.zookeeperMode',
            data: { level: 'project', value: mode },
          })
        }
        selectionRanges={selections}
      />
    </ZookeeperSelectionModel.Provider>
  )
}

export function ProjectZookeeperArea() {
  return <ProjectZookeeperPane />
}
