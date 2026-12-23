import { useSignalEffect } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { layoutPaneToolbarsFacet } from '@src/lib/layout/registry/contract'
import { LegacyAppHeader } from '@src/lib/appHeader/registry/LegacyAppHeader'
import { useNetworkHealthStatus } from '@src/components/NetworkHealthIndicator'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/lib/statusBar/StatusBar'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { WasmErrToast } from '@src/components/WasmErrToast'
import { useEngineConnectionSubscriptions } from '@src/hooks/useEngineConnectionSubscriptions'
import { useHotKeyListener } from '@src/hooks/useHotKeyListener'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useQueryParamEffects } from '@src/hooks/useQueryParamEffects'
import { lspService } from '@src/lang/lsp/registry/contract'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import { useApp, useSingletons } from '@src/lib/boot'
import { WASM_INIT_FAILED_TOAST_ID } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { defaultLayout, LayoutRootNode } from '@src/lib/layout'
import { useDefaultActionLibrary } from '@src/lib/layout/defaultActionLibrary'
import { useDefaultAreaLibrary } from '@src/lib/layout/defaultAreaLibrary'
import { maybeWriteToDisk } from '@src/lib/telemetry'
import { reportRejection } from '@src/lib/trap'
import { xStateValueToString } from '@src/lib/xStateValueToString'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import ModalContainer from 'react-modal-promise'
export function OpenedProject() {
  useSignals()
  const app = useApp()
  useEffect(() => {
    if (window.electron) {
      maybeWriteToDisk(app.fileOperations, window.electron).catch(
        reportRejection
      )
    }
  }, [app.fileOperations])
  const { settings, layout, project, registry } = app
  const { kclManager } = useSingletons()
  const defaultAreaLibrary = useDefaultAreaLibrary()
  const defaultActionLibrary = useDefaultActionLibrary()
  const { state: modelingState } = useModelingContext()
  useQueryParamEffects()
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const autoUpdateDownloadProgress = autoUpdateDownloadProgressSignal.value
  const autoUpdateReady = autoUpdateReadySignal.value
  const lsp = registry.required(lspService)
  const networkHealthStatus = useNetworkHealthStatus()
  const projectName = project?.name || null
  const projectPath = project?.path || null

  // Run LSP file open hook when navigating between projects or files
  useEffect(() => {
    lsp.onProjectOpen(
      {
        name: projectName,
        path: projectPath,
      },
      project?.executingPath ? project.executingFileEntry.value : null
    )
  }, [lsp, projectName, projectPath, project])
  useHotKeyListener(kclManager)
  const settingsValues = settings.useSettings()
  const registryGlobalStatusBarItems = filterStatusBarItemsForScopes(
    registry.observe(statusBarGlobalItemsFacet).value,
    ['file']
  )
  const registryLocalStatusBarItems = filterStatusBarItemsForScopes(
    registry.observe(statusBarLocalItemsFacet).value,
    ['file']
  )
  useEngineConnectionSubscriptions()
  // We can't use the core `effect()` function for this signal, because
  // it is initially set to `true`, and will break the web app.
  // TODO: get the loading pattern of KclManager in order so that it's for real available,
  // then you might be able to uninstall this package and stick to just using signals-core.
  useSignalEffect(() => {
    const needsWasmInitFailedToast =
      !isDesktop() && kclManager.wasmInitFailedSignal.value
    if (needsWasmInitFailedToast) {
      toast.success(
        () =>
          WasmErrToast({
            onDismiss: () => {
              toast.dismiss(WASM_INIT_FAILED_TOAST_ID)
            },
          }),
        {
          id: WASM_INIT_FAILED_TOAST_ID,
          duration: Number.POSITIVE_INFINITY,
          icon: null,
        }
      )
    }
  })

  // Only create the native file menus on desktop
  useEffect(() => {
    if (window.electron) {
      window.electron
        .createModelingPageMenu()
        .then(() => {
          setNativeFileMenuCreated(true)
        })
        .catch(reportRejection)
    }
  }, [])
  const notifications: boolean[] = Object.values(defaultAreaLibrary).map(
    (x) => {
      if ('useNotifications' in x) {
        const obj = x.useNotifications?.()
        return obj !== undefined && Boolean(obj.value)
      }
      return false
    }
  )
  return (
    <div
      className="h-screen flex flex-col overflow-hidden select-none"
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    >
      <div className="relative flex flex-1 flex-col">
        <div className="relative flex items-center flex-col">
          <LegacyAppHeader />
        </div>
        <ModalContainer enterTimeout={0} exitTimeout={0} />
        <section className="pointer-events-auto flex-1">
          <LayoutRootNode
            layout={layout.signal.value || defaultLayout}
            getLayout={layout.get}
            setLayout={layout.set}
            areaLibrary={defaultAreaLibrary}
            actionLibrary={defaultActionLibrary}
            paneToolbars={registry.get(layoutPaneToolbarsFacet)}
            paneOpenBehavior={settingsValues.layout.paneOpenBehavior.current}
            showDebugPanel={settingsValues.debug.showPanel.current}
            notifications={notifications}
            artifactGraph={kclManager.artifactGraph}
          />
        </section>
        <StatusBar
          globalItems={[
            networkHealthStatus,
            ...defaultGlobalStatusBarItems({
              autoUpdateDownloadProgress,
              autoUpdateReady,
              onRestartToUpdate: () => {
                window.electron?.appRestart()
              },
            }),
            ...registryGlobalStatusBarItems,
          ]}
          localItems={[
            ...(settingsValues.debug.showModelingMachineState.current
              ? ([
                  {
                    id: 'modeling-state',
                    element: 'text',
                    label:
                      modelingState.value instanceof Object
                        ? (xStateValueToString(modelingState.value) ?? '')
                        : modelingState.value,
                    toolTip: {
                      children: 'The current state of the modeler',
                    },
                  },
                ] satisfies StatusBarItemType[])
              : []),
            ...registryLocalStatusBarItems,
            ...defaultLocalStatusBarItems,
          ]}
        />
      </div>
    </div>
  )
}
