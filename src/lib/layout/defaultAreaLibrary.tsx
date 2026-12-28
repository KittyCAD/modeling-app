import { useSignals } from '@preact/signals-react/runtime'
import { DEFAULT_SKETCH_SOLVE_DIMMING } from '@src/clientSideScene/sceneUtils'
import { ConnectionStream } from '@src/components/ConnectionStream'
import { DebugPane } from '@src/components/layout/areas/DebugPane'
import { EditorPane } from '@src/components/layout/areas/EditorPane'
import { KclNamedViewsPane } from '@src/components/layout/areas/KclNamedViewsPane'
import { LogsPane } from '@src/components/layout/areas/LoggingPanes'
import { MemoryPane } from '@src/components/layout/areas/MemoryPane'
import { ProjectExplorerPane } from '@src/components/layout/areas/ProjectExplorerPane'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { kclErrorsByFilename } from '@src/lang/errors'
import { useApp, useSingletons } from '@src/lib/boot'
import { BodiesPane } from '@src/lib/kcl/featureTree/BodiesPane'
import { FeatureTreePane } from '@src/lib/kcl/featureTree/FeatureTreePane'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { layoutAreaLibraryFacet } from '@src/lib/layout/registry/contract'
import type { AreaLibrary, AreaTypeDefinition } from '@src/lib/layout/types'
import {
  EngineSceneViewExtensionOverlay,
  engineSceneStreamClassNamesFacet,
  engineSceneStreamLayersFacet,
  engineSceneViewExtensionsFacet,
  mergeEngineSceneClassNames,
} from '@src/registry/contracts/engineScene'
import type { MouseEventHandler } from 'react'
import { useCallback, useMemo, useState } from 'react'

function ModelingArea() {
  useSignals()
  const { auth, registry } = useApp()
  const { state, send } = useModelingContext()
  const authToken = auth.useToken()
  const [sketchSolveDimming, setSketchSolveDimming] = useState(
    DEFAULT_SKETCH_SOLVE_DIMMING
  )
  const engineSceneViewExtensions = registry.observe(
    engineSceneViewExtensionsFacet
  ).value
  const engineSceneStreamClassNames = registry.observe(
    engineSceneStreamClassNamesFacet
  ).value
  const engineSceneStreamLayers =
    registry.observe(engineSceneStreamLayersFacet).value ?? []
  const engineSceneContext = {
    modelingState: state,
    modelingSend: send,
    sketchSolveDimming,
    setSketchSolveDimming,
  }
  const streamClassName = mergeEngineSceneClassNames(
    engineSceneStreamClassNames
  )

  const Replacement = engineSceneViewExtensions.find(
    (view) =>
      view.replacesScene && (view.shouldRegister?.(engineSceneContext) ?? true)
  )?.Component
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div
        className={'absolute inset-0 flex ' + (Replacement ? 'invisible' : '')}
        inert={!!Replacement}
      >
        <div className="relative z-0 min-w-64 min-h-64 flex flex-col flex-1 items-center overflow-hidden">
          <ConnectionStream
            authToken={authToken}
            sketchSolveDimming={sketchSolveDimming}
            streamClassName={streamClassName || undefined}
            streamLayers={engineSceneStreamLayers}
            streamLayerProps={engineSceneContext}
          />
          <EngineSceneViewExtensionOverlay
            extensions={engineSceneViewExtensions.filter(
              (view) => !view.replacesScene
            )}
            {...engineSceneContext}
          />
        </div>
      </div>
      {Replacement && <Replacement {...engineSceneContext} />}
    </div>
  )
}

export const useDefaultAreaLibrary = () => {
  useSignals()
  const { settings, layout, registry } = useApp()
  const { kclManager } = useSingletons()
  const getSettings = settings.get
  const registeredAreaLibrary = registry.observe(layoutAreaLibraryFacet).value
  const onCodeNotificationClick: MouseEventHandler = useCallback(
    (e) => {
      e.preventDefault()
      layout.openPane(DefaultLayoutPaneID.Code)
      kclManager.scrollToFirstErrorDiagnosticIfExists()
    },
    [kclManager, layout]
  )

  return useMemo(
    () =>
      Object.freeze({
        featureTree: {
          hide: () => false,
          shortcut: 'Shift + T',
          Component: FeatureTreePane,
        },
        bodies: {
          hide: () => false,
          Component: BodiesPane,
        },
        namedViews: {
          hide: () => false,
          Component: KclNamedViewsPane,
        },
        modeling: {
          hide: () => false,
          Component: ModelingArea,
        },
        codeEditor: {
          hide: () => false,
          shortcut: 'Shift + C',
          Component: EditorPane,
          useNotifications() {
            const value = kclManager.diagnosticsSignal.value.filter(
              (diagnostic) => diagnostic.severity === 'error'
            ).length
            return useMemo(() => {
              return {
                value,
                onClick: onCodeNotificationClick,
                title: undefined,
              }
            }, [value])
          },
        },
        files: {
          hide: () => false,
          shortcut: 'Shift + F',
          Component: ProjectExplorerPane,
          useNotifications() {
            const title = 'Project files have runtime errors'
            // Only compute runtime errors! Compilation errors are not tracked here.
            const errors = kclErrorsByFilename(kclManager.errorsSignal.value)
            const value = errors.size > 0 ? 'x' : ''
            const onClick: MouseEventHandler = useCallback((e) => {
              e.preventDefault()
              // TODO: When we have generic file open
              // If badge is pressed
              // Open the first error in the array of errors
              // Then scroll to error
              // Do you automatically open the project files
              // kclManager.scrollToFirstErrorDiagnosticIfExists()
            }, [])
            return useMemo(() => ({ value, onClick, title }), [value, onClick])
          },
        },
        variables: {
          hide: () => getSettings().debug.showPanel.current === false,
          shortcut: 'Shift + V',
          Component: MemoryPane,
        },
        logs: {
          hide: () => getSettings().debug.showPanel.current === false,
          shortcut: 'Shift + L',
          Component: LogsPane,
        },
        debug: {
          hide: () => getSettings().debug.showPanel.current === false,
          shortcut: 'Shift + D',
          Component: DebugPane,
        },
        ...registeredAreaLibrary,
      } satisfies AreaLibrary),
    [getSettings, kclManager, onCodeNotificationClick, registeredAreaLibrary]
  )
}

function testArea(name: string): AreaTypeDefinition {
  return {
    hide: () => false,
    Component: () => (
      <div className="self-stretch flex-1 grid place-content-center">
        {name}
      </div>
    ),
  }
}

export const testAreaLibrary = Object.freeze({
  featureTree: testArea('Feature Tree'),
  bodies: testArea('bodies'),
  namedViews: testArea('Views'),
  modeling: testArea('Modeling Scene'),
  ttc: testArea('Zookeeper'),
  codeEditor: testArea('Code Editor'),
  files: testArea('File Explorer'),
  logs: testArea('Logs'),
  variables: testArea('Variables'),
  debug: testArea('Debug'),
} satisfies AreaLibrary)
