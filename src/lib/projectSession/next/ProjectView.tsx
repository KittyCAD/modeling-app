import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { useProjectExperimentalFeaturesCommand } from '@src/lib/kcl/registry/projectExperimentalFeatures'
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
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import { EditorsPane } from '@src/lib/editors/EditorsPane'
import { LayoutRootNode } from '@src/lib/layout/components'
import {
  type AreaLibrary,
  type Layout,
  LayoutType,
} from '@src/lib/layout/types'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { reportRejection } from '@src/lib/trap'
import { useEffect, useMemo, useState } from 'react'

/**
 * Just a temp layout while we build up parity with the old one.
 */
const tempLayout: Layout = {
  id: 'next-editors',
  label: 'Editors',
  type: LayoutType.Simple,
  areaType: 'editors',
}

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
  const { contents, metadata } = session.project.value
  const [layout, setLayout] = useState(() => structuredClone(tempLayout))
  const areaLibrary = useMemo<AreaLibrary>(
    () => ({
      editors: {
        hide: () => false,
        Component: (props) => (
          <ProjectEditorsPane {...props} inputs={inputs} session={session} />
        ),
      },
    }),
    [inputs, session]
  )
  return (
    <div
      className="flex h-screen flex-col bg-default text-default"
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    >
      <ProjectHeaderSessionContext.Provider value={session}>
        <AppHeader items={inputs.header} appearance="project-shell" />
      </ProjectHeaderSessionContext.Provider>
      <main aria-label="Editor views" className="flex min-h-0 flex-1 flex-col">
        <LayoutRootNode
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          layoutName="next"
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      </main>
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
                  label: 'View-only',
                } satisfies StatusBarItemType,
              ]
            : []),
          ...defaultLocalStatusBarItems,
        ]}
      />
    </div>
  )
}

function ProjectEditorsPane({
  inputs,
  session,
  ...props
}: Pick<React.ComponentProps<typeof EditorsPane>, 'layout' | 'onClose'> &
  Pick<React.ComponentProps<typeof ProjectView>, 'inputs' | 'session'>) {
  useSignals()
  const [active, setActive] = useState<EditorViewInstance>()
  useProjectExperimentalFeaturesCommand({
    commands: inputs.commands,
    editor: active?.editor,
    wasm: inputs.wasm.value,
    save: inputs.save.value,
    render: active && inputs.renderEditor(active.editor),
    projectLifetime: session.signal,
  })
  return (
    <EditorsPane
      {...props}
      editors={inputs.editors.value}
      naming={inputs.naming.value}
      onActiveViewChange={setActive}
      indicators={inputs.indicators}
      onOpenEditor={inputs.openEditor}
    />
  )
}
