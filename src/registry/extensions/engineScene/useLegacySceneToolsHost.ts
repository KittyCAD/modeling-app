import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import type { ActiveView } from '@src/lib/kcl/namedViews/activation'
import { uuidv4 } from '@src/lib/utils'
import { useCallback, useMemo } from 'react'
import type { ModelingCmd, UnitLength } from '@kittycad/lib'
import type { SceneToolsHost } from './sceneToolsHost'
import { measurementToolService } from './measurementToolService'
import { physicalAnalysisService } from './physicalAnalysis/physicalAnalysisService'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { Selections } from '@src/machines/modelingSharedTypes'
const emptyGraph: ArtifactGraph = new Map()
const emptySelections: Selections = { graphSelections: [], otherSelections: [] }

/** Adapt the legacy modeling machine once; tool views consume only the explicit host. */
export function useLegacySceneToolsHost(
  namedView?: ReadonlySignal<ActiveView | null>
): SceneToolsHost {
  const { state } = useModelingContext()
  const { engineCommandManager, kclManager, store } = state.context
  const signals = useSignals(1)
  let executing: boolean
  let graph: ArtifactGraph
  let sceneGeneration: number
  let path: string
  let projectPath: string | undefined
  let activeView: ActiveView | null | undefined
  let unit: UnitLength
  try {
    executing = kclManager.isExecutingSignal.value
    graph = kclManager.artifactGraph ?? emptyGraph
    sceneGeneration = kclManager.engineSceneGenerationSignal.value
    path = kclManager.path
    projectPath = kclManager.systemDeps.projectPath.value
    activeView = namedView?.value
    unit =
      kclManager.fileSettings.defaultLengthUnit ??
      store.defaultUnit?.current ??
      DEFAULT_DEFAULT_LENGTH_UNIT
  } finally {
    signals.f()
  }
  const connection = engineCommandManager.connection
  const executionKey = useMemo<string>(uuidv4, [
    engineCommandManager,
    kclManager,
    path,
    projectPath,
    connection,
    sceneGeneration,
    activeView,
  ])
  const isCurrentExecution = useCallback(
    () =>
      kclManager.path === path &&
      kclManager.systemDeps.projectPath.peek() === projectPath &&
      engineCommandManager.connection === connection &&
      kclManager.engineSceneGenerationSignal.peek() === sceneGeneration &&
      !kclManager.isExecutingSignal.peek() &&
      namedView?.peek() === activeView,
    [
      kclManager,
      path,
      projectPath,
      engineCommandManager,
      connection,
      sceneGeneration,
      namedView,
      activeView,
    ]
  )
  const sendModelingCommand = useCallback(
    (cmd: ModelingCmd) =>
      engineCommandManager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: uuidv4(),
        cmd,
      }),
    [engineCommandManager]
  )
  return {
    selections: state.context.selectionRanges ?? emptySelections,
    artifactGraph: graph,
    idle: state.matches('idle'),
    executing,
    unit,
    executionKey,
    isCurrentExecution,
    sendModelingCommand,
    // Resolve when a panel opens; the stream can mount or be replaced after the adapter renders.
    get container() {
      return document.getElementById('stream')
    },
    measurement: measurementToolService,
    physicalAnalysis: physicalAnalysisService,
  }
}
