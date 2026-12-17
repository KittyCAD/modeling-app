import { playwrightFileReads } from '@src/lib/projectSession/next/pendingFileOpen'
import { isPlaywright } from '@src/lib/isPlaywright'
import { useProjectNativeMenu } from '@src/lib/projectSession/next/useProjectNativeMenu'
import { useProjectRemoval } from '@src/lib/projectSession/next/useProjectRemoval'
import { computed } from '@preact/signals-core'
import { useProjectLayoutActions } from '@src/lib/projectSession/next/useProjectLayoutActions'
import { useEditorSelection } from '@src/lib/editors/useEditorSelection'
import { ProjectConversationProvider } from '@src/lib/zookeeper/components/ProjectConversationProvider'
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import { filterStatusBarItemsForScopes } from '@src/lib/statusBar/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/lib/statusBar/StatusBar'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { ProjectFilesPane } from '@src/lib/projectSession/next/ProjectFilesPane'
import {
  ProjectLayout,
  type ProjectPaneContext,
} from '@src/lib/projectSession/next/ProjectLayout'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { reportRejection } from '@src/lib/trap'

import { useEffect, useMemo, useState, Suspense } from 'react'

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
  const selection = useEditorSelection(editors, session)
  const active = selection.active.value
  const model = active && inputs.modelingContexts.value?.value.get(active)
  const hasValidModel = useMemo(
    () =>
      computed(() => {
        const runtime = model?.session.resource.value?.runtime
        return (
          !!runtime?.ast.value?.body.length &&
          !runtime.failed.value &&
          !runtime.executing.value
        )
      }),
    [model]
  )
  const modelingStatus = modelingStatusBarItems(model)
  const projects = inputs.projects.value
  const settings = inputs.settings.value
  const actionLibrary = useProjectLayoutActions(
    commands,
    settings,
    model?.modelExportTarget?.value
  )
  useProjectNativeMenu(inputs, session, actionLibrary)
  useProjectRemoval(session, inputs.router.value)
  const Files = useMemo(
    () =>
      function Files(props: AreaTypeComponentProps & ProjectPaneContext) {
        useSignals()
        const wasm = inputs.wasm.value
        if (!wasm) return null
        return (
          <Suspense fallback={null}>
            <ProjectFilesPane
              {...props}
              getImportAction={(target) =>
                inputs.modelingContexts.peek()?.peek().get(target)?.importFile
              }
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
              rowItems={inputs.rowItems.value}
            />
          </Suspense>
        )
      },
    [commands, editors, projects, inputs, session, settings]
  )
  return (
    <div
      className="flex h-screen flex-col bg-default text-default"
      ref={
        isPlaywright()
          ? (element) => {
              if (!element) return
              Object.defineProperty(element, 'playwrightProject', {
                configurable: true,
                value: {
                  session,
                  editor: active?.editor,
                  saveState: () =>
                    active && inputs.save.peek()?.state(active.editor).peek(),
                  pendingReads: playwrightFileReads(session.signal),
                },
              })
              return () => {
                Reflect.deleteProperty(element, 'playwrightProject')
              }
            }
          : undefined
      }
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    >
      <ProjectHeaderSessionContext.Provider
        value={{ session, activeEditor: active?.editor, hasValidModel }}
      >
        <AppHeader items={inputs.header} appearance="project-shell" />
      </ProjectHeaderSessionContext.Provider>
      <ProjectConversationProvider
        opening={session}
        inputs={inputs.conversation}
        active={selection.active}
      >
        <main
          aria-label="Editor views"
          className="isolate flex min-h-0 flex-1 flex-col"
        >
          <ProjectLayout
            paneToolbars={inputs.paneToolbars.value}
            panes={inputs.panes.value}
            projectLifetime={session.signal}
            active={active}
            editors={editors}
            settings={settings}
            actionLibrary={actionLibrary}
            files={Files}
          />
        </main>
      </ProjectConversationProvider>
      <ProjectStatusBar
        session={session}
        inputs={inputs}
        modelingStatus={modelingStatus}
      />
    </div>
  )
}

function ProjectStatusBar({
  session,
  inputs,
  modelingStatus,
}: {
  session: OpenProjectSession
  inputs: Omit<ProjectShellInputs, 'session'>
  modelingStatus: ReturnType<typeof modelingStatusBarItems>
}) {
  useSignals()
  const { metadata } = session.project.value
  return (
    <StatusBar
      globalItems={[
        ...defaultGlobalStatusBarItems({
          autoUpdateDownloadProgress: autoUpdateDownloadProgressSignal.value,
          autoUpdateReady: autoUpdateReadySignal.value,
          onRestartToUpdate: () => {
            window.electron?.appRestart()
          },
        }),
        ...filterStatusBarItemsForScopes(inputs.globalStatusItems.value, [
          'project',
        ]),
        ...modelingStatus.start,
      ]}
      localItems={[
        ...(!metadata.readWriteAccess
          ? [
              {
                id: 'read-only',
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
