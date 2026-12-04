import { NIL as uuidNIL } from 'uuid'
import { computed, effect, type Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { billingService } from '@src/lib/billing/registry/contract'
import { useApp } from '@src/lib/boot'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { projectPaneData } from '@src/lib/projectSession/next/ProjectFilesPane'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { reportRejection, isErr } from '@src/lib/trap'
import { authService } from '@src/registry/contracts/auth'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { ZookeeperSelectionModel } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperPane } from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import { ZookeeperPaneFrame } from '@src/lib/zookeeper/components/ZookeeperPaneFrame'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import {
  createZookeeperSessionController,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { useContext, useEffect } from 'react'
import type { AreaTypeComponentProps } from '@src/lib/layout'

const pendingDisposals = new Map<string, Promise<void>>()
const emptySelection = { graphSelections: [], otherSelections: [] }

/** Keep the chat connected for the project opening, including while its pane is closed. */
export function ProjectZookeeperConnection({
  opening,
  output,
}: {
  opening: OpenProjectSession
  output: Signal<ZookeeperSessionController | undefined>
}) {
  useSignals()
  const { registry } = useApp()
  const chat = useContext(ProjectZookeeperContext)
  const model = chat?.model
  const editor = chat?.editor
  const projects = registry.required(projectSessionService)
  const auth = registry.optional(authService)
  const billing = registry.optional(billingService)
  const files = registry.optional(fileOperationsService)
  const projectOperations = registry.optional(projectOperationsService)
  const settings = registry.required(settingsService)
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
        projectPath: path,
        projectOperations,
        session: { refreshProject },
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
          const storage = registry
            .get(projectStorageProvidersFacet)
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
      output.value = controller
    })().catch(reportRejection)
    return () => {
      opening.signal.removeEventListener('abort', stop)
      stop()
    }
  }, [
    auth,
    billing,
    editor,
    files,
    loggedIn,
    model,
    opening,
    output,
    projectOperations,
    projects,
    readOnly,
    registry,
    settings,
  ])
  return null
}

export function ProjectZookeeperPane(props: AreaTypeComponentProps) {
  useSignals()
  const { registry } = useApp()
  const chat = useContext(ProjectZookeeperContext)
  const opening = registry.required(projectSessionService).currentSession.value
  const loggedIn = registry.optional(authService)?.isLoggedIn.value
  const model = chat?.model.value
  const selections = model?.selection.value ?? emptySelection
  const controller = chat?.controller.value
  const project = opening?.project.value
  if (project && !project.metadata.readWriteAccess)
    return (
      <ZookeeperPane
        {...props}
        readOnlyProjectPath={project.contents.path}
        selectionRanges={selections}
      />
    )
  if (!controller)
    return (
      <ZookeeperPaneFrame {...props}>
        <p role="status" className="p-3">
          {loggedIn ? 'Starting Zookeeper…' : 'Sign in to use Zookeeper'}
        </p>
      </ZookeeperPaneFrame>
    )
  return (
    <ZookeeperSelectionModel.Provider value={model?.model}>
      <ZookeeperPane
        {...props}
        controller={controller}
        selectionRanges={selections}
      />
    </ZookeeperSelectionModel.Provider>
  )
}
