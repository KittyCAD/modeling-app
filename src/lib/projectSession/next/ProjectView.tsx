import { useSignals } from '@preact/signals-react/runtime'
import { AppHeader } from '@src/lib/appHeader/registry/AppHeader'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import { useApp } from '@src/lib/boot'
import { OPEN_EDITOR_COMMAND } from '@src/lib/editors/commands'
import { EditorsPane } from '@src/lib/editors/EditorsPane'
import {
  editorNamingService,
  editorsService,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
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
export function ProjectView({ session }: { session: OpenProjectSession }) {
  useSignals()
  const { registry, commands } = useApp()
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  useEffect(() => {
    void window.electron
      ?.createEditorPageMenu?.()
      .then(() => setNativeFileMenuCreated(true))
      .catch(reportRejection)
  }, [])
  const editors = registry.required(editorsService)
  const { contents, metadata } = session.project.value
  const [layout, setLayout] = useState(() => structuredClone(tempLayout))
  const areaLibrary = useMemo<AreaLibrary>(
    () => ({
      editors: {
        hide: () => false,
        Component: (props) => (
          <EditorsPane
            {...props}
            editors={editors}
            naming={registry.optional(editorNamingService)}
            indicators={registry.observe(editorTabIndicatorsFacet)}
            onOpenEditor={() =>
              commands.send({
                type: 'Find and select command',
                data: {
                  name: OPEN_EDITOR_COMMAND.name,
                  groupId: OPEN_EDITOR_COMMAND.groupId,
                },
              })
            }
          />
        ),
      },
    }),
    [editors, commands, registry]
  )
  return (
    <div
      className="flex h-screen flex-col bg-default text-default"
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    >
      <ProjectHeaderSessionContext.Provider value={session}>
        <AppHeader showAppTitle={false} />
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
          {
            id: 'project-path',
            element: 'text',
            label: session.project.value.storage
              ? 'Personal Cloud'
              : contents.path,
            className: 'max-w-[50vw] [&>span]:truncate',
            toolTip: {
              children: contents.path,
            },
          },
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
        ]}
      />
    </div>
  )
}
