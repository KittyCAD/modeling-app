import { syncProjectEdits } from '@src/lib/zookeeper/syncProjectEdits'
import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { NIL as uuidNIL } from 'uuid'
import { computed, type Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { reportRejection, isErr } from '@src/lib/trap'
import { ZookeeperSelectionModel } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperPane } from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import { ZookeeperPaneView } from '@src/lib/zookeeper/components/ZookeeperPaneView'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import {
  createZookeeperSessionController,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { useContext, useEffect } from 'react'
import type { AreaTypeComponentProps } from '@src/lib/layout'

const emptySelection = { graphSelections: [], otherSelections: [] }

/** Keep the chat connected for the project opening, including while its pane is closed. */
export function ProjectZookeeperConnection({
  opening,
  inputs,
  output,
}: {
  inputs: Pick<
    ProjectConversationInputs,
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
  const document = chat?.document
  const editor = chat?.editor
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
  useEffect(() => {
    if (
      !auth ||
      !connections ||
      !accountId ||
      !billing ||
      !files ||
      !projectOperations
    )
      return
    const path = opening.project.peek().contents.path
    if (readOnly) {
      connections.close(path)
      return
    }
    if (opening.signal.aborted) return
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
    opening.signal.addEventListener('abort', stop, { once: true })
    void (async () => {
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
      const controller = await connections.connect(
        {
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
          projectOperations: saving
            ? syncProjectEdits(
                projectOperations,
                () => projects.currentSession.peek(),
                editors,
                saving,
                opening
              )
            : projectOperations,
          session: { refreshProject },
          projectHost: {
            identity: () => (project.value ? opening : undefined),
            project: () => project.value,
            activeEditor: currentModel,
            activeSource: () => {
              const active = editor?.value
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
            const storage = storageProviders.value
              .map((resolve) => resolve(path))
              .find(Boolean)
            if (!storage)
              return Promise.reject(
                new Error('The project storage is unavailable')
              )
            await storage.refresh(isCurrent, revision)
          },
        },
        createZookeeperSessionController,
        lifetime.signal
      )
      if (!lifetime.signal.aborted) output.value = controller
    })().catch(reportRejection)
    return () => {
      opening.signal.removeEventListener('abort', stop)
      stop()
    }
  }, [
    auth,
    billing,
    editor,
    editors,
    saving,
    files,
    connections,
    accountId,
    document,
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

export function ProjectZookeeperPane(props: AreaTypeComponentProps) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const opening = chat?.opening
  const loggedIn = chat?.auth.value?.isLoggedIn.value
  const document = chat?.document.value
  const selections = document?.selectionRanges.value ?? emptySelection
  const controller = chat?.controller.value
  const project = opening?.project.value
  if (project && !project.metadata.readWriteAccess)
    return (
      <ZookeeperPane
        {...props}
        onCopy={chat?.editableCopy(project.contents.path)}
      />
    )
  if (!controller || !chat)
    return (
      <ZookeeperPaneView {...props}>
        <p role="status" className="p-3">
          {loggedIn ? 'Starting Zookeeper…' : 'Sign in to use Zookeeper'}
        </p>
      </ZookeeperPaneView>
    )
  return (
    <ZookeeperSelectionModel.Provider value={document?.editor}>
      <ZookeeperPane
        {...props}
        controller={controller}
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
