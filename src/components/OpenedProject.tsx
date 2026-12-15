import { useProjectEditingLocked } from '@src/lib/zookeeper/useProjectEditingLocked'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useSignalEffect } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { layoutPaneToolbarsFacet } from '@src/lib/layout/registry/contract'
import { LegacyAppHeader } from '@src/lib/appHeader/registry/LegacyAppHeader'
import { useNetworkHealthStatus } from '@src/components/NetworkHealthIndicator'
import { useNetworkMachineStatus } from '@src/components/NetworkMachineIndicator'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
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
import { BillingTransition } from '@src/lib/billing'
import { useApp, useSingletons } from '@src/lib/boot'
import { WASM_INIT_FAILED_TOAST_ID } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { defaultLayout, LayoutRootNode } from '@src/lib/layout'
import { useDefaultActionLibrary } from '@src/lib/layout/defaultActionLibrary'
import { useDefaultAreaLibrary } from '@src/lib/layout/defaultAreaLibrary'
import { PATHS } from '@src/lib/paths'
import { maybeWriteToDisk } from '@src/lib/telemetry'
import { reportRejection } from '@src/lib/trap'
import { xStateValueToString } from '@src/lib/xStateValueToString'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
  statusBarLocalItemsFacet,
} from '@src/registry/contracts/statusBar'
import { useApplyRememberedOnboardingWorkflow } from '@src/routes/Onboarding/utils'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import ModalContainer from 'react-modal-promise'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: project navigation and onboarding query detection (useLocation, useSearchParams).
import { useLocation } from 'react-router-dom'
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
  const { auth, billing, settings, layout, project, registry } = app
  const { kclManager } = useSingletons()
  const editingLocked = useProjectEditingLocked()
  const readOnly =
    editingLocked ||
    Boolean(
      project &&
        !app.projectSession.storageFor(project.path).writeAvailability.value
          .writable
    )
  const editorPath = kclManager.path
  useEffect(() => {
    kclManager.editorView.dispatch({
      effects: kclManager.storageReadOnlyCompartment.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    })
  }, [kclManager, editorPath, readOnly])
  const defaultAreaLibrary = useDefaultAreaLibrary()
  const defaultActionLibrary = useDefaultActionLibrary()
  const { state: modelingState } = useModelingContext()
  useQueryParamEffects()
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const location = useLocation()
  const autoUpdateDownloadProgress = autoUpdateDownloadProgressSignal.value
  const autoUpdateReady = autoUpdateReadySignal.value
  const lsp = registry.required(lspService)
  const networkHealthStatus = useNetworkHealthStatus()
  const networkMachineStatus = useNetworkMachineStatus()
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
  const machineApiEnabled = settingsValues.app.machineApi.current
  const registryGlobalStatusBarItems = filterStatusBarItemsForScopes(
    registry.observe(statusBarGlobalItemsFacet).value,
    ['file']
  )
  const registryLocalStatusBarItems = filterStatusBarItemsForScopes(
    registry.observe(statusBarLocalItemsFacet).value,
    ['file']
  )
  const executingPath = project?.executingPathSignal.value?.value
  const activeFileRoutePath = executingPath
    ? PATHS.FILE + '/' + encodeURIComponent(executingPath)
    : undefined
  const authToken = auth.useToken()
  const onboardingStatus =
    settingsValues.app.onboardingStatus.current ||
    settingsValues.app.onboardingStatus.default
  useApplyRememberedOnboardingWorkflow(location.pathname, onboardingStatus)
  useEngineConnectionSubscriptions()
  useEffect(() => {
    // Not too useful for regular flows but on modeling view refresh,
    // fetch the token count. The regular flow is the count is initialized
    // by the Projects view.
    billing.send({
      type: BillingTransition.Update,
      apiToken: authToken,
    })

    // Tell engineStream to wait for dependencies to start streaming.
    // When leaving the modeling scene, cut the engine stream.

    return () => {
      // Add any logic to be called when the page gets unmounted.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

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
          {editingLocked && (
            <div
              role="status"
              className="bg-2 w-full px-3 py-1 text-center text-xs"
            >
              Read only while ZooKeeper is working
            </div>
          )}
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
          activeFileRoutePath={activeFileRoutePath}
          globalItems={[
            networkHealthStatus,
            ...(isDesktop() && machineApiEnabled ? [networkMachineStatus] : []),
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
