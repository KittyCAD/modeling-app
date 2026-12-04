import { computed, effect } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { billingService } from '@src/lib/billing/registry/contract'
import { useApp } from '@src/lib/boot'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import type { Editor } from '@src/lib/editors/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  createProjectPaneFiles,
  projectPaneData,
} from '@src/lib/projectSession/next/ProjectFilesPane'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { authService } from '@src/registry/contracts/auth'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { ZookeeperSelectionModel } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperPane } from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import {
  ZookeeperPaneDock,
  ZookeeperPaneFrame,
} from '@src/lib/zookeeper/components/ZookeeperPaneFrame'
import {
  createZookeeperSessionController,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { useContext, useEffect, useState } from 'react'

const pendingDisposals = new Map<string, Promise<void>>()

/** Attach the conversation to the document and native model owned by this Modeling view. */
export function ModelingZookeeper({
  owner,
  editor,
}: {
  owner: MachineModelingOwner
  editor: Editor
}) {
  useSignals()
  const { registry } = useApp()
  const dock = useContext(ZookeeperPaneDock)
  const projects = registry.required(projectSessionService)
  const opening = projects.currentSession.value
  const auth = registry.optional(authService)
  const billing = registry.optional(billingService)
  const files = registry.optional(fileOperationsService)
  const projectOperations = registry.optional(projectOperationsService)
  const editors = registry.required(editorsService)
  const save = registry.optional(editorSaveService)
  const settings = registry.required(settingsService)
  const providers = registry.observe(projectStorageProvidersFacet)
  const loggedIn = auth?.isLoggedIn.value
  const readOnly = editor.readOnly.value
  const [controller, setController] = useState<ZookeeperSessionController>()

  useEffect(() => {
    setController(undefined)
    if (
      !opening ||
      !auth ||
      !loggedIn ||
      !billing ||
      !files ||
      !projectOperations ||
      readOnly
    )
      return
    const actions = createProjectPaneFiles(
      opening,
      projects,
      editors,
      files,
      save
    )
    const path = opening.project.peek().contents.path
    const project = computed(() => {
      if (projects.currentSession.value !== opening || editor.signal.aborted)
        return
      return {
        ...projectPaneData(opening, projects.listFiles()),
        projectId: settings.current.value.meta.id.current,
      }
    })
    let active = true
    let controller: ZookeeperSessionController | undefined
    let removeAuthObserver: (() => void) | undefined
    const stop = () => {
      if (!active) return
      active = false
      removeAuthObserver?.()
      if (!controller) return
      const disposal = controller.dispose()
      pendingDisposals.set(path, disposal)
      void disposal.catch(reportRejection).finally(() => {
        if (pendingDisposals.get(path) === disposal)
          pendingDisposals.delete(path)
      })
    }
    const signal = AbortSignal.any([
      opening.signal,
      editor.signal,
      owner.signal,
    ])
    signal.addEventListener('abort', stop, { once: true })
    void (async () => {
      await pendingDisposals.get(path)?.catch(reportRejection)
      if (!active || signal.aborted) return
      const openFile = (path: string) => actions.open(path)
      const refreshProject = async () => {
        await actions.refresh()
        return project.peek()
      }
      const refreshCloudStorage = async (
        isCurrent: () => boolean,
        revision?: string
      ) => {
        const storage = providers
          .peek()
          .map((resolve) => resolve(path))
          .find(Boolean)
        if (!storage)
          return Promise.reject(new Error('The project storage is unavailable'))
        await storage.refresh(isCurrent, revision)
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
        kclManager: owner.model,
        projectId: project.peek()?.projectId,
        projectPath: path,
        projectOperations,
        session: { openFile, refreshProject },
        projectHost: {
          identity: () => (project.value ? opening : undefined),
          project: () => project.value,
          activeEditor: () => project.value && owner.model,
          activeFile: () => {
            const path = editor.src.value
            return (
              project.value &&
              projects.listFiles().find((entry) => entry.path === path)
            )
          },
          reloadFiles: async (isCurrent) => {
            if (isCurrent()) await actions.refresh()
          },
        },
        refreshCloudStorage,
      })
      removeAuthObserver = effect(() =>
        controller?.updateAuthToken(auth.token.value ?? '')
      )
      setController(controller)
    })().catch(reportRejection)
    return () => {
      signal.removeEventListener('abort', stop)
      stop()
    }
  }, [
    auth,
    billing,
    editor,
    editors,
    files,
    loggedIn,
    opening,
    owner,
    projectOperations,
    projects,
    providers,
    readOnly,
    save,
    settings,
  ])

  if (!dock) return null
  const selectionRanges = owner.modelingSnapshot.value.context.selectionRanges
  if (readOnly && opening)
    return (
      <ZookeeperPane
        {...dock}
        readOnlyProjectPath={opening.project.value.contents.path}
        selectionRanges={selectionRanges}
      />
    )
  if (!controller)
    return (
      <ZookeeperPaneFrame {...dock}>
        <p role="status" className="p-3">
          {loggedIn ? 'Starting Zookeeper…' : 'Sign in to use Zookeeper'}
        </p>
      </ZookeeperPaneFrame>
    )
  return (
    <ZookeeperSelectionModel.Provider value={owner.model}>
      <ZookeeperPane
        {...dock}
        controller={controller}
        selectionRanges={selectionRanges}
      />
    </ZookeeperSelectionModel.Provider>
  )
}
