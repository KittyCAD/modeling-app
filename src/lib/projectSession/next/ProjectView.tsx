import { modelingMenuTargetsService } from '@src/lib/kcl/modeling/projectMenuActions'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
} from '@src/registry/contracts/statusBar'
import { useSignals } from '@preact/signals-react/runtime'
import { AppHeaderFrame } from '@src/components/AppHeaderFrame'
import { useInternetStatusItem } from '@src/components/InternetStatusIndicator'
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
import { editorsService } from '@src/lib/editors/registry/contract'
import { ProjectFilesPane } from '@src/lib/projectSession/next/ProjectFilesPane'
import {
  ProjectLayout,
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
import { useEffect, useMemo, Suspense } from 'react'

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
  const internetStatus = useInternetStatusItem()
  useEffect(() => {
    void window.electron?.createEditorPageMenu?.().catch(reportRejection)
  }, [])
  const editors = registry.required(editorsService)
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
        context={{ type: 'project', session, settingsBasePath }}
      />
      <main aria-label="Editor views" className="flex min-h-0 flex-1 flex-col">
        <ProjectLayout
          editors={editors}
          settings={settings}
          commands={commands}
          files={Files}
          modelingTargets={registry.optional(modelingMenuTargetsService)}
        />
      </main>
      <StatusBar
        globalItems={[
          internetStatus,
          ...defaultGlobalStatusBarItems({
            autoUpdateDownloadProgress: downloadProgress,
            autoUpdateReady: updateReady,
            onRestartToUpdate: () => {
              window.electron?.appRestart()
            },
          }),
          ...filterStatusBarItemsForScopes(
            registry.observe(statusBarGlobalItemsFacet).value,
            ['project']
          ),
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
                  label: 'Read-only',
                } satisfies StatusBarItemType,
              ]
            : []),
          ...defaultLocalStatusBarItems,
        ]}
      />
    </div>
  )
}
