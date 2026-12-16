import { filterStatusBarItemsForScopes } from '@src/registry/contracts/statusBar'
import { ProjectConversationProvider } from '@src/lib/zookeeper/components/ProjectConversationProvider'
import { useEditorSelection } from '@src/lib/editors/useEditorSelection'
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
import { EditorTabs } from '@src/lib/editors/EditorsPane'
import { LayoutRootNode } from '@src/lib/layout/components'
import {
  type AreaLibrary,
  type Layout,
  LayoutType,
} from '@src/lib/layout/types'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { reportRejection } from '@src/lib/trap'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'

const Chat = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperPane }) => ({ default: ProjectZookeeperPane })
  )
)

const Files = lazy(() =>
  import('./ProjectFilesPane').then(({ ProjectFilesPane }) => ({
    default: ProjectFilesPane,
  }))
)

const projectSidebarLayout: Layout = {
  id: 'next-sidebar',
  label: 'Project',
  type: LayoutType.Splits,
  orientation: 'inline',
  sizes: [20, 55, 25],
  children: [
    {
      id: 'next-left',
      label: 'Project sidebar',
      type: LayoutType.Panes,
      side: 'inline-start',
      controlBar: { type: 'standard', actions: [] },
      activeIndices: [0],
      sizes: [100],
      splitOrientation: 'block',
      children: [
        {
          id: 'next-files',
          label: 'Project Files',
          type: LayoutType.Simple,
          areaType: 'files',
          icon: 'folder',
        },
      ],
    },
    {
      id: 'next-editors',
      label: 'Editors',
      type: LayoutType.Simple,
      areaType: 'editors',
    },
    {
      id: 'next-chat',
      label: 'Project conversation',
      type: LayoutType.Panes,
      side: 'inline-end',
      controlBar: { type: 'standard', actions: [] },
      activeIndices: [],
      sizes: [100],
      splitOrientation: 'block',
      children: [
        {
          id: 'next-zookeeper',
          label: 'Zookeeper',
          type: LayoutType.Simple,
          areaType: 'zookeeper',
          icon: 'sparkles',
        },
      ],
    },
  ],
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
  const editors = inputs.editors.value
  const naming = inputs.naming.value
  const { contents, metadata } = session.project.value
  const [layout, setLayout] = useState(() =>
    structuredClone(projectSidebarLayout)
  )
  const selection = useEditorSelection(editors, session)
  const areaLibrary = useMemo<AreaLibrary>(
    () => ({
      zookeeper: {
        hide: () => false,
        Component: (props) => (
          <Suspense fallback={null}>
            <Chat {...props} />
          </Suspense>
        ),
      },
      files: {
        hide: () => false,
        Component: function Sidebar(props) {
          useSignals()
          const wasm = inputs.wasm.value
          if (!wasm) return null
          return (
            <Suspense fallback={null}>
              <Files
                {...props}
                active={selection.active.value}
                session={session}
                editors={editors}
                projects={inputs.projects.value}
                settings={inputs.settings.value}
                commands={inputs.commands.value}
                wasm={wasm}
                files={inputs.files.value}
                keymap={inputs.keymap.value}
                save={inputs.save.value}
                history={inputs.history.value?.forSession(session)}
                storage={inputs.storage.value
                  .map((resolve) =>
                    resolve(session.project.value.contents.path)
                  )
                  .find(Boolean)}
                rowItems={inputs.rowItems.value}
              />
            </Suspense>
          )
        },
      },
      editors: {
        hide: () => false,
        Component: (props) => (
          <EditorTabs
            {...props}
            selection={selection}
            editors={editors}
            naming={naming}
            indicators={inputs.indicators}
            onOpenEditor={inputs.openEditor}
          />
        ),
      },
    }),
    [editors, naming, inputs, selection, session]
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
      <ProjectConversationProvider
        opening={session}
        inputs={inputs.conversation}
        active={selection.active}
      >
        <main
          aria-label="Editor views"
          className="flex min-h-0 flex-1 flex-col"
        >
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
      </ProjectConversationProvider>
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
