import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { NIL as uuidNIL } from 'uuid'
import {
  computed,
  signal,
  effect,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import { useApp } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { homeTools, homePreview } from '@src/lib/workspaces/presets'
import {
  homeComposerPrompts,
  type ChatView,
  type ChatConnection,
} from '@src/lib/zookeeper/registry/composer'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { openingEdits } from '@src/lib/zookeeper/openingEdits'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { reportRejection, isErr } from '@src/lib/trap'
import { ZookeeperSelectionModel } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperPane } from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import {
  createZookeeperSessionController,
  hasStartedConversation,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { useContext, useLayoutEffect } from 'react'
import { HomePreviewContext } from '@src/lib/projectSession/next/HomePreviewContext'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import { matchesChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'

const idleConnectionLifetimeMs = 60000
const emptySelection = { graphSelections: [], otherSelections: [] }

/** Keep the chat connected for the project opening, including while its pane is closed. */
export function ProjectZookeeperConnection({
  activeGroup,
  opening,
  inputs,
  output,
}: {
  activeGroup: ReadonlySignal<EditorAreaGroup | undefined>
  inputs: Pick<
    ProjectConversationInputs,
    | 'projectClientCommands'
    | 'connections'
    | 'auth'
    | 'billing'
    | 'editors'
    | 'save'
    | 'files'
    | 'projectOperations'
    | 'projects'
    | 'editors'
    | 'saving'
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
  const request = homePrompts?.selection.value
  const selection =
    request && matchesChatProject(opening.project.value, request.project)
      ? request
      : undefined
  const commands = inputs.projectClientCommands.value
  const projects = inputs.projects.value
  const editors = inputs.editors.value
  const saving = inputs.saving.value
  const auth = inputs.auth.value
  const billing = inputs.billing.value
  const files = inputs.files.value
  const projectOperations = inputs.projectOperations.value
  const settings = inputs.settings.value
  const loggedIn = auth?.isLoggedIn.value
  const account = auth?.user.value?.id
  const readOnly = !opening.project.value.metadata.readWriteAccess
  useLayoutEffect(() => {
    if (
      !auth ||
      !connections ||
      !saving ||
      !accountId ||
      !billing ||
      !files ||
      !projectOperations
    )
      return
    const path = opening.project.peek().contents.path
    const initial = homePrompts?.takeSelection(selection)
    const create = (): ChatConnection => {
      const view = signal<ChatView | undefined>({ activeGroup, model, editor })
      const id = settings.current.peek().meta.id.current
      const projectId = id === uuidNIL ? undefined : id
      const project = computed(() => {
        if (projects.currentSession.value !== opening || opening.signal.aborted)
          return
        return { ...projectPaneData(opening, projects.listFiles()), projectId }
      })
      const currentModel = () => {
        const current = view.value?.model?.value
        return project.value && current && !current.signal.aborted
          ? current.model
          : undefined
      }
      const projectReference = {
        ...projectPaneData(opening, projects.listFiles()),
        projectId,
      }
      let active = true
      let dirty = false
      const refreshProject = async () => {
        if (!project.peek()) {
          dirty = true
          return
        }
        const contents = await getProjectContents(files, path, opening.signal)
        if (!project.peek()) {
          dirty = true
          return
        }
        const error = projects.updateProject(opening, {
          ...opening.project.peek(),
          contents,
        })
        if (isErr(error)) return Promise.reject(error)
        return project.peek()
      }
      const activity = homePrompts?.activity ?? createApplicationActivity()
      const controller: ZookeeperSessionController =
        createZookeeperSessionController({
          activity,
          initialConversationId: initial,
          apiToken: auth.token.peek() ?? '',
          billing,
          conversationStore: makeProjectZookeeperConversationStore(
            files,
            path,
            getEnvironmentNameFromEnv(env())
          ),
          fileOperations: files,
          projectId,
          projectReference,
          projectOperations,
          session: { refreshProject },
          clientCommands:
            commands &&
            connectApplication(commands, {
              registry,
              activity,
              files,
              conversationId: () => controller.currentConversationId.value,
              hasQueuedPrompt: () => controller.queue.value.length > 0,
              resumeSketch: (description, isCurrent) =>
                controller.sendOrQueue(description, undefined, [], isCurrent),
              isResponding: () =>
                controller.actor.getSnapshot().context.awaitingResponse,
              resume: () =>
                controller.sendOrQueue(
                  'Continue the paused action after checking the current Workspace and model.',
                  undefined,
                  []
                ),
              opening,
              activeGroup: () => view.value?.activeGroup.value,
              isCurrent: () =>
                active &&
                !!view.value &&
                !!project.value &&
                auth.isLoggedIn.value,
              getApiToken: () => auth.token.peek() ?? '',
              confirm: (message) => window.confirm(message),
            }),
          projectHost: {
            isDetached: () => active && !opening.signal.aborted && !view.value,
            identity: () => (project.value ? opening : undefined),
            project: () => project.value,
            activeEditor: currentModel,
            documents: () => {
              const saving = inputs.save.peek()
              if (!project.peek() || !saving) return
              return { editors: inputs.editors.peek().editors.peek(), saving }
            },
            activeSource: () => {
              const active = view.value?.editor?.value
              const path = active?.src.value
              const file =
                path &&
                projects.listFiles().find((entry) => entry.path === path)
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
      const release = projects.retain(opening)
      let expiry: ReturnType<typeof setTimeout> | undefined
      const stopAuth = effect(() => {
        if (!auth.isLoggedIn.value || auth.user.value?.id !== account)
          queueMicrotask(close)
        else controller.updateAuthToken(auth.token.value ?? '')
      })
      const stopIdle = effect(() => {
        const id = controller.currentConversationId.value
        const running =
          controller.queue.value.length ||
          (id &&
            controller.conversationDetails.value.get(id)?.status === 'working')
        clearTimeout(expiry)
        // Keep the live turn and its project alive, including while the Home tab changes projects.
        if (!view.value && !running)
          expiry = setTimeout(close, idleConnectionLifetimeMs)
      })
      function close() {
        if (!active) return
        active = false
        stopAuth()
        stopIdle()
        clearTimeout(expiry)
        opening.signal.removeEventListener('abort', close)
        homePrompts?.remove(controller)
        void controller
          .dispose()
          .catch(reportRejection)
          .finally(() => {
            if (typeof release === 'function') release()
          })
      }
      opening.signal.addEventListener('abort', close, { once: true })
      return {
        opening,
        account,
        controller,
        close,
        attach(binding) {
          view.value = binding
          if (dirty) {
            dirty = false
            void refreshProject().catch(reportRejection)
          }
          return () => {
            if (view.peek() !== binding) return
            view.value = undefined
            if (!homePrompts) close()
          }
        },
      }
    }
    if (projects.currentSession.peek() !== opening || opening.signal.aborted)
      return
    const connection =
      homePrompts?.acquire(
        opening,
        account,
        (controller) =>
          initial === undefined ||
          (initial === null
            ? !hasStartedConversation(controller)
            : controller.currentConversationId.peek() === initial),
        create
      ) ?? create()
    const controller = connection.controller
    const detach = connection.attach({ model, editor, activeGroup })
    const prompt = homePrompts?.take(path)
    if (prompt) {
      controller.sendOrQueue(prompt.text, prompt.mode, prompt.attachments)
    }
    output.value = controller
    const tabs = registry.optional(workspaceTabsService)
    const stopKey = effect(() => {
      if (!homePrompts) return
      const started = hasStartedConversation(controller)
      const layout = tabs?.library.active.value
      if (layout?.definition.id === homePreview.id && !layout.arranging.value)
        layout.collapseTemporarily(started ? homeTools : undefined)
      const id = started ? controller.currentConversationId.value : undefined
      homePrompts.setActiveKey(conversationKey(path, id))
    })
    return () => {
      stopKey()
      if (output.peek() === controller) {
        output.value = undefined
        if (homePrompts) homePrompts.setActiveKey(undefined)
      }
      detach()
    }
  }, [
    activeGroup,
    account,
    selection,
    commands,
    auth,
    billing,
    editor,
    editors,
    saving,
    files,
    loggedIn,
    homePrompts,
    model,
    opening,
    output,
    projectOperations,
    projects,
    readOnly,
    inputs.editors,
    inputs.save,
    inputs.storage,
    registry,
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
  const preview = useContext(HomePreviewContext)
  const navigation = useRecentChatNavigation()
  const { registry } = useApp()
  const sessions = registry.optional(homeComposerPrompts)
  const modeling =
    registry.optional(workspaceTabsService)?.library.active.value?.definition
      .id === 'modeling'
  const loggedIn = chat?.auth.value?.isLoggedIn.value
  const document = chat?.document.value
  const selections = document?.selectionRanges.value ?? emptySelection
  const controller = chat?.controller.value
  const project = opening?.project.value
  if (project && !project.metadata.readWriteAccess)
    return <ZookeeperPane onCopy={chat?.editableCopy(project.contents.path)} />
  if (!controller || !chat || controller.projectPath !== project?.contents.path)
    return (
      <p role="status" className="p-3">
        {loggedIn ? 'Starting Zookeeper…' : 'Sign in to use Zookeeper'}
      </p>
    )
  const existingChat = hasStartedConversation(controller)
  return (
    <ZookeeperSelectionModel.Provider value={document?.editor}>
      <ZookeeperPane
        controller={controller}
        composer={{
          autoFocus,
          onCommand,
          onNewChat: navigation.newChat,
          home: preview,
          existingChat,
          homeMode: preview ? sessions?.reasoning.value : undefined,
          projectPicker:
            (preview || modeling) && project ? (
              <HomeProjectPicker
                project={project}
                locked={modeling}
                existingChat={existingChat}
              />
            ) : undefined,
        }}
        renderFrame={autoFocus ? (_menu, content) => content : undefined}
        userAvatarSrc={chat.auth.value?.user.value?.image}
        zookeeperMode={chat.settings.value.current.value.app.zookeeperMode}
        onMlCopilotModeChange={(mode) => {
          if (preview && sessions) return sessions.setReasoning(mode)
          chat.settings.value.send({
            type: 'set.app.zookeeperMode',
            data: { level: 'project', value: mode },
          })
        }}
        selectionRanges={selections}
      />
    </ZookeeperSelectionModel.Provider>
  )
}

export function ProjectZookeeperArea() {
  return <ProjectZookeeperPane />
}
