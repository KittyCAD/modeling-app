import type { Editor } from '@src/lib/editors/registry/contract'
import { playwrightFileReads } from '@src/lib/projectSession/next/pendingFileOpen'
import { isPlaywright } from '@src/lib/isPlaywright'
import { useProjectNativeMenu } from '@src/lib/projectSession/next/useProjectNativeMenu'
import { useProjectRemoval } from '@src/lib/projectSession/next/useProjectRemoval'
import { computed } from '@preact/signals-core'
import { createProjectWorkspace } from '@src/lib/workspaces/projectWorkspace'
import { useSignal } from '@preact/signals-react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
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
import { ProjectLayout } from '@src/lib/projectSession/next/ProjectLayout'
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
  const settings = inputs.settings.value
  useProjectNativeMenu(inputs, session, active, model?.modelExportTarget?.value)
  useProjectRemoval(session, inputs.router.value)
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
        <AppHeader items={inputs.header} appearance="project-shell" />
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
        editor={active?.editor}
        session={session}
        inputs={inputs}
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
  const { metadata } = session.project.value
  const workspaceSelection = inputs.tabs.value?.selection.value
  return (
    <StatusBar
      workspace={
        workspaceSelection?.arrangement
          ? {
              tabId: workspaceSelection.tabId,
              arrangement: workspaceSelection.arrangement,
              areas: inputs.areas.value,
              companions: inputs.companions.value,
              opening: session,
              editor,
            }
          : undefined
      }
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
