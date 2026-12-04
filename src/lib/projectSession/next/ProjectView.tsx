import { useSignal } from '@preact/signals-react'
import { effect } from '@preact/signals-core'
import {
  ProjectZookeeperContext,
  type ZookeeperModel,
} from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import { modelingMenuTargetsService } from '@src/lib/kcl/modeling/projectMenuActions'
import { useProjectExperimentalFeaturesCommand } from '@src/lib/kcl/registry/projectExperimentalFeatures'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
} from '@src/registry/contracts/statusBar'
import { useSignals } from '@preact/signals-react/runtime'
import { AppHeaderFrame } from '@src/components/AppHeaderFrame'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import { useApp } from '@src/lib/boot'
import { editorsService, type Editor } from '@src/lib/editors/registry/contract'
import { ProjectFilesPane } from '@src/lib/projectSession/next/ProjectFilesPane'
import {
  ProjectLayout,
  useActiveProjectView,
  type ProjectPaneContext,
} from '@src/lib/projectSession/next/ProjectLayout'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { reportRejection } from '@src/lib/trap'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { keymapService } from '@src/registry/contracts/keymap'
import { projectExplorerRowContextMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { useEffect, useMemo, Suspense, lazy } from 'react'

const ProjectZookeeperConnection = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperConnection }) => ({
      default: ProjectZookeeperConnection,
    })
  )
)

/** Show the captured project without legacy modeling providers. */
export function ProjectView({
  session,
  settingsBasePath,
}: {
  session: OpenProjectSession
  settingsBasePath: string
}) {
  useSignals()
  const downloadProgress = autoUpdateDownloadProgressSignal.value
  const updateReady = autoUpdateReadySignal.value
  const { registry, commands } = useApp()
  useEffect(() => {
    void window.electron?.createEditorPageMenu?.().catch(reportRejection)
  }, [])
  const editors = registry.required(editorsService)
  const active = useActiveProjectView(editors)
  const model =
    active && registry.optional(modelingViewContextsService)?.value.get(active)
  useProjectExperimentalFeaturesCommand({
    commands,
    editor: active?.editor,
    wasm: registry.observe(wasmPromiseFacet).value,
    save: registry.optional(editorSaveService),
    render: model?.render,
    projectLifetime: session.signal,
  })
  const modelingStatus = modelingStatusBarItems(model)
  const chatController = useSignal<ZookeeperSessionController | undefined>(
    undefined
  )
  const chatModel = useSignal<ZookeeperModel | undefined>(undefined)
  const chatEditor = useSignal<Editor | undefined>(undefined)
  useEffect(() => {
    chatEditor.value = active?.editor
  }, [active, chatEditor])
  useEffect(
    () =>
      effect(() => {
        chatModel.value = model?.zookeeperModel?.value
      }),
    [chatModel, model]
  )
  const chat = useMemo(
    () => ({
      controller: chatController,
      model: chatModel,
      editor: chatEditor,
    }),
    [chatController, chatModel, chatEditor]
  )
  const { contents, metadata } = session.project.value
  const projects = registry.required(projectSessionService)
  const settings = registry.required(settingsService)
  const Files = useMemo(
    () =>
      function Files(props: AreaTypeComponentProps & ProjectPaneContext) {
        useSignals()
        const wasm = registry.observe(wasmPromiseFacet).value
        if (!wasm) return null
        return (
          <Suspense fallback={null}>
            <ProjectFilesPane
              {...props}
              session={session}
              editors={editors}
              projects={projects}
              settings={settings}
              commands={commands}
              wasm={wasm}
              files={registry.required(fileOperationsService)}
              keymap={registry.optional(keymapService)}
              save={registry.optional(editorSaveService)}
              history={registry
                .optional(projectHistoryService)
                ?.forSession(session)}
              storage={registry
                .observe(projectStorageProvidersFacet)
                .value.map((resolve) =>
                  resolve(session.project.peek().contents.path)
                )
                .find(Boolean)}
              rowItems={
                registry.observe(projectExplorerRowContextMenuItemsFacet).value
              }
            />
          </Suspense>
        )
      },
    [commands, editors, projects, registry, session, settings]
  )
  return (
    <div className="flex h-screen flex-col bg-default text-default">
      <AppHeaderFrame
        context={{
          type: 'project',
          session,
          settingsBasePath,
          activeView: active,
        }}
      />
      <ProjectZookeeperContext.Provider value={chat}>
        <Suspense fallback={null}>
          <ProjectZookeeperConnection
            opening={session}
            output={chatController}
          />
        </Suspense>
        <main
          aria-label="Editor views"
          className="isolate flex min-h-0 flex-1 flex-col"
        >
          <ProjectLayout
            projectLifetime={session.signal}
            active={active}
            editors={editors}
            settings={settings}
            commands={commands}
            files={Files}
            modelingTargets={registry.optional(modelingMenuTargetsService)}
          />
        </main>
      </ProjectZookeeperContext.Provider>
      <StatusBar
        globalItems={[
          ...modelingStatus.start.filter(
            ({ id }) => id === 'modeling:engine-health'
          ),
          ...defaultGlobalStatusBarItems({
            autoUpdateDownloadProgress: downloadProgress,
            autoUpdateReady: updateReady,
            onRestartToUpdate: () => {
              window.electron?.appRestart()
            },
          }),
          ...modelingStatus.start.filter(
            ({ id }) => id !== 'modeling:engine-health'
          ),
          ...filterStatusBarItemsForScopes(
            registry.observe(statusBarGlobalItemsFacet).value,
            ['project']
          ),
          ...(!session.project.value.storage
            ? [
                {
                  id: 'project-path',
                  element: 'text',
                  label: contents.path,
                  className: 'max-w-[50vw] [&>span]:truncate',
                  toolTip: { children: contents.path },
                } satisfies StatusBarItemType,
              ]
            : []),
        ]}
        localItems={[
          ...(!metadata.readWriteAccess
            ? [
                {
                  id: 'read-only',
                  element: 'text',
                  label: 'Read-only',
                } satisfies StatusBarItemType,
              ]
            : []),
          ...modelingStatus.end,
          ...defaultLocalStatusBarItems,
        ]}
      />
    </div>
  )
}
