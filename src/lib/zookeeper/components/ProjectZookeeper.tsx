import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { createHomeModelReveal } from '@src/lib/zookeeper/registry/homeModelReveal'
import { applicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { NIL as uuidNIL } from 'uuid'
import { computed, effect, type Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import { useApp } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { createExchangeRecorder } from '@src/lib/zookeeper/exchangeHistory'
import { openingEdits } from '@src/lib/zookeeper/openingEdits'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { reportRejection, isErr } from '@src/lib/trap'
import {
  ZookeeperSelectionModel,
  type ZoodleViewport,
} from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperPane } from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import {
  createZookeeperSessionController,
  hasStartedConversation,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { useContext, useLayoutEffect, useState } from 'react'
import { AreaCaptureContext } from '@src/lib/workspaces/AreaCaptureContext'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import { matchesChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'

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
  const editor = chat?.editor
  const request = homePrompts?.selection.value
  const selection =
    request && matchesChatProject(opening.project.value, request.project)
      ? request
      : undefined
  const document = chat?.document
  const commands = inputs.projectClientCommands?.value
  const connections = inputs.connections.value
  const projects = inputs.projects.value
  const editors = inputs.editors.value
  const saving = inputs.saving.value
  const auth = inputs.auth.value
  const billing = inputs.billing.value
  const files = inputs.files.value
  const projectOperations = inputs.projectOperations.value
  const settings = inputs.settings.value
  const accountId = auth?.isLoggedIn.value && auth.user.value?.id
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
    if (readOnly) {
      connections.close(path)
      homePrompts?.cancel(selection)
      return
    }
    if (opening.signal.aborted) return
    const initial = homePrompts?.takeSelection(selection)
    const activity = homePrompts?.activity ?? createApplicationActivity()
    const currentAccount = computed(() => {
      const session = inputs.auth.value
      return session?.isLoggedIn.value && session.user.value?.id === accountId
        ? accountId
        : undefined
    })
    const storageProviders = inputs.storage
    const project = computed(() => {
      if (projects.currentSession.value !== opening || opening.signal.aborted)
        return
      const projectId = settings.current.value.meta.id.current
      return {
        ...projectPaneData(opening.project.value, projects.listFiles()),
        projectId: projectId === uuidNIL ? undefined : projectId,
      }
    })
    const currentModel = () => {
      const current = document?.value
      return project.value && current && !current.signal.aborted
        ? current.editor
        : undefined
    }
    const lifetime = new AbortController()
    const stop = () => {
      lifetime.abort()
      output.value = undefined
    }
    const close = () => {
      stop()
      homePrompts?.cancel(selection)
    }
    opening.signal.addEventListener('abort', close, { once: true })
    void (async () => {
      const refreshProject = async () => {
        if (opening.signal.aborted) return
        const contents = await getProjectContents(files, path, opening.signal)
        if (opening.signal.aborted) return
        const error = projects.updateProject(opening, {
          ...opening.project.peek(),
          contents,
        })
        if (isErr(error)) return Promise.reject(error)
      }
      const projectReference = project.peek()
      if (!projectReference) return
      const preview = createHomeModelReveal(registry, opening, lifetime.signal)
      const history = registry
        .optional(projectHistoryService)
        ?.forSession(opening)
      const controller = await connections.connect(
        {
          initialConversationId: initial,
          activity,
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
          projectOperations: openingEdits(
            opening,
            projectOperations,
            editors,
            saving,
            history &&
              createExchangeRecorder({
                opening,
                history,
                files,
                operations: projectOperations,
                editors,
                saving,
                refresh: refreshProject,
              })
          ),
          refreshOpening: refreshProject,
          prepareModelReveal: preview.prepare,
          activeGroup: () => activeGroup.value,
          connectCommands:
            commands &&
            ((current) =>
              connectApplication(commands, {
                projects,
                accountId: currentAccount,
                inputs: applicationInputs(registry),
                activity,
                files,
                conversationId: () =>
                  connections.forPath(path)?.currentConversationId.value,
                isResponding: () =>
                  !!connections.forPath(path)?.actor.getSnapshot().context
                    .awaitingResponse,
                resume: () =>
                  connections
                    .forPath(path)
                    ?.sendOrQueue(
                      'Continue the paused action after checking the current Workspace and model.',
                      undefined,
                      []
                    ),
                opening,
                activeGroup: () => current()?.activeGroup?.(),
                isCurrent: () =>
                  current()?.projectHost.identity() === opening &&
                  currentAccount.value === accountId &&
                  inputs.projectClientCommands.peek() === commands,
                getApiToken: () => auth.token.peek() ?? '',
                confirm: (message) => window.confirm(message),
              })),
          projectHost: {
            identity: () => (project.value ? opening : undefined),
            project: () => project.value,
            activeEditor: currentModel,
            documents: () => ({
              editors: editors.editors
                .peek()
                .filter((editor) => editors.openingFor(editor) === opening),
              saving,
            }),
            activeSource: () => {
              const active = editor?.value
              const path = active?.src.value
              const file =
                path &&
                projects.listFiles().find((entry) => entry.path === path)
              return project.value && active && file
                ? {
                    file,
                    code: active.contents.value,
                    isBinary: !!active.binary,
                  }
                : undefined
            },
            activeFile: () => {
              const path = currentModel()?.path
              return projects.listFiles().find((entry) => entry.path === path)
            },
          },
          savedRevision: () =>
            storageProviders
              .peek()
              .map((resolve) => resolve(path))
              .find(Boolean)
              ?.savedRevision?.(),
        },
        createZookeeperSessionController,
        lifetime.signal,
        () => projects.retain(opening)
      )
      if (lifetime.signal.aborted) return
      if (!controller) {
        homePrompts?.fail(selection)
        return
      }
      output.value = controller
      const stopCloudPreview = preview.watchCloud(controller.hasPendingWork)
      const stopKey = effect(() => {
        if (!homePrompts) return
        const started = hasStartedConversation(controller)
        const id = started ? controller.currentConversationId.value : undefined
        homePrompts.setActiveKey(conversationKey(path, id))
      })
      lifetime.signal.addEventListener(
        'abort',
        () => {
          stopCloudPreview?.()
          stopKey()
          if (!output.peek()) homePrompts?.setActiveKey(undefined)
        },
        { once: true }
      )
    })().catch((error) => {
      if (!lifetime.signal.aborted) homePrompts?.fail(selection)
      reportRejection(error)
    })
    return () => {
      opening.signal.removeEventListener('abort', close)
      stop()
    }
  }, [
    registry,
    homePrompts,
    selection,
    auth,
    billing,
    editor,
    editors,
    saving,
    files,
    connections,
    accountId,
    activeGroup,
    commands,
    document,
    opening,
    output,
    projectOperations,
    projects,
    readOnly,
    inputs.storage,
    inputs.auth,
    inputs.projectClientCommands,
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
  const navigation = useRecentChatNavigation()
  const preview = navigation.homeConversation
  const { registry } = useApp()
  const sessions = registry.optional(homeComposerPrompts)
  const tabs = registry.optional(workspaceTabsService)
  const workspace = tabs?.selection.value
  const modeling = workspace?.workspace.id === 'modeling'
  const capture = useContext(AreaCaptureContext)
  const previewCapture =
    capture && capture.editorId === chat?.editor.value?.id
      ? capture.source.value
      : undefined
  const editor = chat?.editor.value
  const [composerElement, setComposerElement] = useState<HTMLDivElement | null>(
    null
  )
  const visible = useAreaVisibility()
  const [workspaceCanvas, setWorkspaceCanvas] = useState<Element | null>(null)
  useLayoutEffect(() => {
    // A collapsed Area keeps its composer mounted in a detached portal.
    if (!visible) return
    setWorkspaceCanvas(
      composerElement?.closest('[data-workspace-canvas]') ?? null
    )
  }, [composerElement, visible])
  const modelingContexts = registry.optional(modelingViewContextsService)?.value
  const viewports: Omit<ZoodleViewport, 'label'>[] = []
  if (workspaceCanvas && editor) {
    for (const [group, context] of modelingContexts ?? []) {
      if (group.editor.id !== editor.id) continue
      const scene = context.session.resource.value
      const target = scene?.element.closest<HTMLElement>(
        '[data-modeling-viewport]'
      )
      if (!scene || !target || !workspaceCanvas.contains(target)) continue
      const id = target
        .closest('[data-area-instance]')
        ?.getAttribute('data-area-instance')
      if (id)
        viewports.push({
          id,
          target,
          capture: scene.captureScreenshot,
        })
    }
  }
  viewports.sort((a, b) =>
    a.target.compareDocumentPosition(b.target) &
    Node.DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1
  )
  const zoodleViewports = viewports.map((viewport, index) => ({
    ...viewport,
    label: `Modeling pane ${index + 1}`,
  }))
  const loggedIn = chat?.auth.value?.isLoggedIn.value
  const document = chat?.document.value
  const selections = document?.selectionRanges.value ?? emptySelection
  const controller = chat?.controller.value
  const project = opening?.project.value
  if (project && !project.metadata.readWriteAccess)
    return <ZookeeperPane onCopy={chat?.editableCopy(project.contents.path)} />
  const failed = sessions?.failed.value
  if (
    failed &&
    project &&
    !controller &&
    matchesChatProject(project, failed.project)
  )
    return (
      <div role="alert" className="p-3">
        <p>Zookeeper couldn’t connect to this project.</p>
        <button type="button" onClick={() => sessions.retry(failed)}>
          Retry connection
        </button>
      </div>
    )
  if (!controller || !chat || controller.projectPath !== project?.contents.path)
    return (
      <p role="status" className="p-3">
        {loggedIn ? 'Starting Zookeeper…' : 'Sign in to use Zookeeper'}
      </p>
    )
  const existingChat = hasStartedConversation(controller)
  return (
    <ZookeeperSelectionModel.Provider value={document?.editor}>
      <div ref={setComposerElement} className="contents">
        <ZookeeperPane
          controller={controller}
          composer={{
            autoFocus,
            onCommand,
            onNewChat: navigation.newChat,
            onFirstPrompt: preview ? navigation.focusConversation : undefined,
            home: preview,
            previewCapture,
            zoodleViewports,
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
      </div>
    </ZookeeperSelectionModel.Provider>
  )
}

export function ProjectZookeeperArea() {
  return <ProjectZookeeperPane />
}
