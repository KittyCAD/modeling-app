import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import type { ProjectWorkspaceSelection } from '@src/lib/workspaces/projectWorkspace'
import {
  HomePreviewContext,
  HomePreviewCaptureContext,
  type PreviewCapture,
  HomePreviewDesignActionContext,
} from '@src/lib/projectSession/next/HomePreviewContext'
import { playwrightFileReads } from '@src/lib/projectSession/next/pendingFileOpen'
import { isPlaywright } from '@src/lib/isPlaywright'
import { useProjectNativeMenu } from '@src/lib/projectSession/next/useProjectNativeMenu'
import { useProjectRemoval } from '@src/lib/projectSession/next/useProjectRemoval'
import { signal } from '@preact/signals-core'
import { useSignal } from '@preact/signals-react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ProjectConversationProvider } from '@src/lib/zookeeper/components/ProjectConversationProvider'
import { useSignals } from '@preact/signals-react/runtime'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { ProjectLayout } from '@src/lib/projectSession/next/ProjectLayout'
import { type OpenProjectSession } from '@src/lib/projectSession/next/contract'

import { reportRejection } from '@src/lib/trap'

import { useEffect, useMemo, useState } from 'react'

/** Show the captured project without legacy modeling providers. */
export function ProjectView({
  session,
  inputs,
  selected,
  active,
}: {
  selected: ProjectWorkspaceSelection
  active?: EditorAreaGroup
  session: OpenProjectSession
  inputs: Omit<WorkspaceShellInputs, 'session'>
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
  const activeChatView = useSignal<EditorAreaGroup>()
  useEffect(() => {
    activeChatView.value = active
  }, [active, activeChatView])
  const homePreview = selected.workspace?.id === 'home.preview'
  const previewEditor = homePreview ? active?.editor.id : undefined
  const previewCapture = useMemo(
    () =>
      previewEditor && {
        editorId: previewEditor,
        source: signal<PreviewCapture>(),
      },
    [previewEditor]
  )
  const workspaceSelection = selected.tabs?.selection
  const openDesign =
    homePreview &&
    workspaceSelection &&
    selected.options.some((option) => option.id === 'modeling')
      ? () =>
          void switchWorkspace(workspaceSelection, 'modeling').catch(
            reportRejection
          )
      : undefined
  const settings = inputs.settings.value
  useProjectNativeMenu(inputs, session, active)
  useProjectRemoval(session, inputs.router.value)
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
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
      <HomePreviewContext.Provider value={selected.preview}>
        <HomePreviewCaptureContext.Provider value={previewCapture}>
          <ProjectConversationProvider
            tabId={selected.tabId}
            opening={session}
            inputs={inputs.conversation}
            active={activeChatView}
          >
            <main
              aria-label="Editor views"
              className="isolate flex min-h-0 flex-1 flex-col"
            >
              <HomePreviewDesignActionContext.Provider value={openDesign}>
                <ProjectLayout
                  key={selected.tabId}
                  selected={selected}
                  active={active}
                  editors={editors}
                  settings={settings}
                  opening={session}
                  visibility={inputs.visibility.value}
                  areas={inputs.areas.value}
                  companions={inputs.companions.value}
                  definitions={inputs.definitions.value}
                />
              </HomePreviewDesignActionContext.Provider>
            </main>
          </ProjectConversationProvider>
        </HomePreviewCaptureContext.Provider>
      </HomePreviewContext.Provider>
    </div>
  )
}
