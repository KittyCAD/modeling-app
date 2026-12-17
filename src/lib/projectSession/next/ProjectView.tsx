import type { Editor } from '@src/lib/editors/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { useWorkspace } from '@src/lib/workspaces/useWorkspace'
import { useSignal } from '@preact/signals-react'
import { ProjectConversationProvider } from '@src/lib/zookeeper/components/ProjectConversationProvider'
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import { filterStatusBarItemsForScopes } from '@src/registry/contracts/statusBar'
import { useSignals } from '@preact/signals-react/runtime'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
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
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ProjectFilesPane } from '@src/lib/projectSession/next/ProjectFilesPane'
import {
  ProjectLayout,
  useActiveAreaGroup,
  type ProjectPaneContext,
} from '@src/lib/projectSession/next/ProjectLayout'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { reportRejection } from '@src/lib/trap'

import { useEffect, useLayoutEffect, useMemo, useState, Suspense } from 'react'
import { HomePreviewContext } from '@src/lib/projectSession/next/HomePreviewContext'

/** Show the captured project without legacy modeling providers. */
export function ProjectView({
  session,
  inputs,
}: {
  session: OpenProjectSession
  inputs: Omit<ProjectShellInputs, 'session'>
}) {
  useSignals()
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const commands = inputs.commands.value
  useEffect(() => {
    void window.electron
      ?.createEditorPageMenu?.()
      .then(() => setNativeFileMenuCreated(true))
      .catch(reportRejection)
  }, [])
  const editors = inputs.editors.value
  const selected = useWorkspace(inputs, session)
  const fallback = useActiveAreaGroup(editors, session)
  const active = selected.tabs ? selected.view : fallback
  const openFile = selected.tabs ? selected.openFile : undefined
  const model = active && inputs.modelingContexts.value?.value.get(active)
  const homePreview = selected.workspace?.id === 'home.preview'
  useLayoutEffect(() => {
    if (!homePreview || !model?.preview) return
    const preview = model.preview
    preview.value = true
    return () => {
      model.selection.clear()
      preview.value = false
    }
  }, [homePreview, model])
  const modelingStatus = modelingStatusBarItems(model)
  const activeChatView = useSignal<EditorAreaGroup>()
  useLayoutEffect(() => {
    activeChatView.value = active
  }, [active, activeChatView])
  const projects = inputs.projects.value
  const settings = inputs.settings.value
  const Files = useMemo(
    () =>
      function Files(props: ProjectPaneContext) {
        useSignals()
        const wasm = inputs.wasm.value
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
              files={inputs.files.value}
              keymap={inputs.keymap.value}
              save={inputs.save.value}
              history={inputs.history.value?.forSession(session)}
              storage={inputs.storage.value
                .map((resolve) => resolve(session.project.peek().contents.path))
                .find(Boolean)}
              openFile={openFile}
              rowItems={inputs.rowItems.value}
            />
          </Suspense>
        )
      },
    [commands, editors, projects, inputs, session, settings, openFile]
  )
  return (
    <div
      className="flex h-screen flex-col bg-default text-default"
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    >
      <ProjectHeaderSessionContext.Provider
        value={
          homePreview
            ? undefined
            : {
                session,
                commands,
                modelExportTarget: model?.modelExportTarget?.value,
                machineApiEnabled:
                  settings.current.value.app.machineApi.currentSignal.value,
              }
        }
      >
        <WorkspaceSelectionContext.Provider value={selected}>
          <AppHeader items={inputs.header} appearance="project-shell" />
        </WorkspaceSelectionContext.Provider>
      </ProjectHeaderSessionContext.Provider>
      <HomePreviewContext.Provider value={homePreview}>
        <ProjectConversationProvider
          opening={session}
          inputs={inputs}
          active={activeChatView}
          tabId={selected.tabId}
        >
          <main
            aria-label="Editor views"
            className="isolate flex min-h-0 flex-1 flex-col"
          >
            <ProjectLayout
              key={selected.tabId}
              opening={session}
              areas={inputs.areas.value}
              selected={selected}
              projectLifetime={session.signal}
              active={active}
              editors={editors}
              settings={settings}
              files={Files}
            />
          </main>
        </ProjectConversationProvider>
      </HomePreviewContext.Provider>
      <ProjectStatusBar
        session={session}
        inputs={inputs}
        editor={active?.editor}
        modelingStatus={modelingStatus}
      />
    </div>
  )
}

function ProjectStatusBar({
  editor,
  session,
  inputs,
  modelingStatus,
}: {
  session: OpenProjectSession
  inputs: Omit<ProjectShellInputs, 'session'>
  editor?: Editor
  modelingStatus: ReturnType<typeof modelingStatusBarItems>
}) {
  useSignals()
  const { contents, metadata } = session.project.value
  const tabs = inputs.tabs.value
  return (
    <StatusBar
      workspace={
        tabs ? { library: tabs.library, opening: session, editor } : undefined
      }
      visible={
        inputs.settings.value.current.value.layout.alwaysShowStatusBar
          .currentSignal.value
      }
      globalItems={[
        ...modelingStatus.start.filter(
          ({ id }) => id === 'modeling:engine-health'
        ),
        ...defaultGlobalStatusBarItems({
          autoUpdateDownloadProgress: autoUpdateDownloadProgressSignal.value,
          autoUpdateReady: autoUpdateReadySignal.value,
          onRestartToUpdate: () => {
            window.electron?.appRestart()
          },
        }),
        ...modelingStatus.start.filter(
          ({ id }) => id !== 'modeling:engine-health'
        ),
        ...filterStatusBarItemsForScopes(inputs.globalStatusItems.value, [
          'project',
        ]),
        ...(!session.project.value.storage
          ? [
              {
                id: 'project-path',
                arrangement: { label: 'Project path', icon: 'folder' },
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
                arrangement: {
                  label: 'View-only',
                  icon: 'lockClosed',
                },
                element: 'text',
                label: 'View-only',
              } satisfies StatusBarItemType,
            ]
          : []),
        ...modelingStatus.end,
        ...defaultLocalStatusBarItems,
      ]}
    />
  )
}
