import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { EditorPathInput } from '@src/lib/editors/EditorPathInput'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { isPlaywright } from '@src/lib/isPlaywright'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { ProjectLayout } from '@src/lib/projectSession/next/ProjectLayout'
import { playwrightFileReads } from '@src/lib/projectSession/next/pendingFileOpen'
import { useProjectNativeMenu } from '@src/lib/projectSession/next/useProjectNativeMenu'
import { useProjectRemoval } from '@src/lib/projectSession/next/useProjectRemoval'
import { reportRejection } from '@src/lib/trap'
import type { ProjectWorkspaceSelection } from '@src/lib/workspaces/projectWorkspace'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { ProjectConversationProvider } from '@src/lib/zookeeper/components/ProjectConversationProvider'

import { useEffect, useState } from 'react'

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
  const naming = inputs.naming.value
  const renaming =
    naming &&
    editors
      .areaGroupsForProject(session)
      .find((view) => naming.state(view.editor).value?.viewId === view.id)
  const activeChatView = useSignal<EditorAreaGroup>()
  useEffect(() => {
    activeChatView.value = active
  }, [active, activeChatView])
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
          {naming && renaming && (
            <div className="relative z-10 h-0">
              <div className="absolute top-0 left-1 max-w-sm rounded border b-4 bg-default py-1 shadow-md">
                <EditorPathInput
                  editor={renaming.editor}
                  naming={naming}
                  onFinish={() => {
                    const code = renaming.codeView.peek()
                    if (code?.dom.isConnected) code.focus()
                    else renaming.element.peek()?.focus()
                  }}
                />
              </div>
            </div>
          )}
          <ProjectLayout
            key={selected.tabId}
            selected={selected}
            active={active}
            editors={editors}
            settings={settings}
            opening={session}
            visibility={inputs.visibility.value}
            areas={inputs.areas.value}
            reports={inputs.reports}
            companions={inputs.companions.value}
            definitions={inputs.definitions.value}
          />
        </main>
      </ProjectConversationProvider>
    </div>
  )
}
