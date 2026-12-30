import { modelingCommands } from '@src/lib/kcl/modeling/commands'
import { isLegacySketchSelected, resolveToCodeRef } from '@src/lang/queryAst'
import { getSketchBlockForArtifact } from '@src/lang/std/artifactGraph'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import {
  applyLegacyCodemod,
  isLegacyCodemod,
} from '@src/lib/kcl/machine/legacyCodemods'
import {
  deleteSelection,
  hideGeometry,
} from '@src/lib/kcl/modeling/editCommands'
import { changeSelection } from '@src/lib/kcl/modeling/selectionChange'
import type { SketchSolveInput } from '@src/lib/kcl/sketch/session'
import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import { toProjectRelativePath, webSafePathSplit } from '@src/lib/paths'
import { sanitizeProjectName } from '@src/lib/projectName'
import {
  getEngineTopologyFallbackNormalized,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import type {
  EnginePrimitiveSelection,
  Selections,
} from '@src/machines/modelingSharedTypes'
import { isSketchBlockSelected } from '@src/machines/sketchSolve/sketchSolveImpl'
import { createInteractionSession } from '@src/lib/kcl/modeling/interactionSession'
import type {
  SessionActions,
  ModelingMachineEvent,
} from '@src/lib/kcl/modeling/interactionSession'
import { reportRejection } from '@src/lib/trap'
import {
  exportModel,
  makeModel,
  type ExportSource,
} from '@src/lib/kcl/modeling/outputCommands'
import type { SketchDocument } from '@src/lib/kcl/sketch/document'
import { sceneControls } from '@src/lib/kcl/scene/controls'
import { startSketchSession } from '@src/lib/kcl/sketch/session'
import {
  beginSketch,
  editSketch,
  exitSketch,
} from '@src/lib/kcl/modeling/sketchLifecycle'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'

/** Keep native publication and project storage outside the controller. */
export type ModelingSessionInput = ModelingMachineInput & {
  sketchDocument: SketchDocument
  output: ExportSource
  captureOutput: () => () => boolean
}

export interface ModelingServices {
  controls: SessionActions['controls']
  exportModel(
    request: ReturnType<typeof exportRequest>,
    signal: AbortSignal
  ): ReturnType<typeof exportModel>
  beginSketch: typeof beginSketch
  editSketch: typeof editSketch
  openSketch(
    input: Pick<
      SketchSolveInput,
      | 'sketchTools'
      | 'initialSketchSolvePlane'
      | 'sketchId'
      | 'initialSceneGraphDelta'
    >,
    finished: (owner: SketchHandle) => void
  ): SketchHandle
}

/** Bind one interaction session to the document, engine and scene owned by this view. */
export function createModelingSession(
  { sketchDocument, output, captureOutput, ...input }: ModelingSessionInput,
  overrides: Partial<ModelingServices> = {},
  reportError: (error: unknown) => void = reportRejection
) {
  const services: ModelingServices = {
    beginSketch,
    editSketch,
    controls: sceneControls(input),
    exportModel: (request, signal) =>
      exportModel({
        signal,
        current: captureOutput(),
        input: { ...request, kclManager: output },
      }),
    openSketch: (request, finished) =>
      startSketchSession(
        {
          ...request,
          sceneInfra: input.sketchModel.sceneInfra,
          sceneEntitiesManager: input.sketchModel.sceneEntitiesManager,
          rustContext: input.rustContext,
          document: sketchDocument,
        },
        finished
      ),
    ...overrides,
  }

  const { geometry: model, rustContext, wasmInstance } = input
  return createInteractionSession(
    {
      controls: services.controls,
      hasGeometry: () => model.artifactGraph.size > 0,
      select: (selectionRanges, event) =>
        changeSelection({
          selectionRanges,
          engineCommandManager: input.engineCommandManager,
          selectionEditor: input.selectionEditor,
          event,
        }),
      sketchTarget(selection) {
        if (isSketchBlockSelected(selection, model.artifactGraph))
          return 'existing'
        return isLegacySketchSelected(
          selection,
          model.ast,
          model.artifactGraph,
          wasmInstance
        )
          ? 'legacy'
          : 'new'
      },
      editSketch: (selection, event, signal) =>
        services.editSketch({
          input: existingSketchRequest(
            input,
            model.artifactGraph,
            selection,
            event
          ),
          signal,
        }),
      beginSketch: (selection, event, signal) =>
        services.beginSketch({
          input: newSketchRequest(input, selection, event),
          signal,
        }),
      openSketch: (result, finished) =>
        services.openSketch(
          {
            sketchTools: input.sketchTools,
            initialSketchSolvePlane: result.plane,
            sketchId: result.sketchSolveId,
            initialSceneGraphDelta: result.initialSceneGraphDelta,
          },
          finished
        ),
      exitSketch: (newSketchSource) =>
        exitSketch({ input: { context: input }, newSketchSource }),
      commands: modelingCommands({
        canExport: () =>
          !input.results.hasErrors() && input.results.ast.body.length > 0,
        isCommandOpen: () => input.isCommandOpen?.() ?? false,
        isCodemod: isLegacyCodemod,
        applyCodemod: (event) =>
          applyLegacyCodemod({
            input: { event, kclManager: model, rustContext, wasmInstance },
          }),
        exportModel: (event, signal) =>
          services.exportModel(exportRequest(input, event), signal),
        makeModel: (data, signal) =>
          makeModel({
            signal,
            current: captureOutput(),
            input: {
              ...data,
              rustContext,
              machineManager: input.machineManager,
            },
          }),
        hideGeometry: (objects) =>
          hideGeometry({
            input: {
              data: { objects },
              kclManager: model,
              rustContext,
              wasmInstance,
            },
          }),
        deleteSelection: (selectionRanges) =>
          deleteSelection({
            input: {
              selectionRanges,
              systemDeps: { kclManager: model, rustContext },
            },
          }),
      }),
    },
    reportError
  )
}
export type ModelingSession = ReturnType<typeof createModelingSession>

function exportRequest(
  context: Pick<
    ModelingMachineInput,
    'projectRef' | 'rustContext' | 'store'
  > & {
    results: Pick<ModelingMachineInput['results'], 'path' | 'currentFileName'>
  },
  event: Extract<ModelingMachineEvent, { type: 'Export' }>
) {
  const project = context.projectRef?.current
  const currentFileName = context.results.currentFileName ?? ''
  // start with the file name by default, eg. "other.kcl"
  let fileName = currentFileName
  if (currentFileName === PROJECT_ENTRYPOINT && project) {
    // currentFileName is "main.kcl"

    const projectRelativePath = toProjectRelativePath(
      project.path,
      context.results.path
    )
    if (projectRelativePath === PROJECT_ENTRYPOINT) {
      // root "main.kcl" -> use project title or directory name
      fileName = project.title?.trim() || project.name
    } else if (!projectRelativePath.startsWith('../')) {
      // "subfolder/main.kcl" -> export as "subfolder.gltf" (in case gltf format)
      fileName = webSafePathSplit(projectRelativePath).at(-2) || currentFileName
    }
  }
  fileName = fileName.replace(/\.kcl$/i, '') // remove trailing .kcl
  fileName = sanitizeProjectName(fileName, 'output') // remove slash, backslash
  let extension: string = event.data.type

  if (event.data.type === 'gltf' && event.data.storage === 'binary') {
    extension = 'glb'
  } else if (event.data.type === 'rhino') {
    extension = '3dm'
  }

  fileName += `.${extension}` // add file extension

  return {
    data: event.data,
    rustContext: context.rustContext,
    defaultUnit: context.store?.defaultUnit,
    fileName,
  }
}
type SketchResources = Pick<
  ModelingMachineInput,
  'sketchModel' | 'rustContext' | 'engineCommandManager' | 'projectRef'
>

function newSketchRequest(
  context: SketchResources & Pick<ModelingMachineInput, 'wasmInstance'>,
  selectionRanges: Selections,
  event: Extract<ModelingMachineEvent, { type: 'Select sketch solve plane' }>
) {
  const graphFaceSelection = selectionRanges.graphSelections.find(
    (candidate) =>
      candidate.engineEntityId === event.data ||
      (candidate.entityRef?.type === 'face' &&
        candidate.entityRef.face_id === event.data)
  )
  const graphFaceTopology = graphFaceSelection
    ? getEngineTopologyFallbackNormalized(graphFaceSelection)
    : null
  let primitiveFaceReference: EnginePrimitiveSelection | undefined
  if (graphFaceSelection?.entityRef?.type === 'face' && graphFaceTopology) {
    primitiveFaceReference = {
      type: 'enginePrimitive',
      entityId:
        graphFaceSelection.engineEntityId ??
        graphFaceSelection.entityRef.face_id,
      parentEntityId: graphFaceTopology.parentId,
      primitiveIndex: graphFaceTopology.primitiveIndex,
      primitiveType: 'face',
    }
  } else {
    // Legacy selections store untagged generated faces separately.
    primitiveFaceReference = selectionRanges.otherSelections.find(
      (selection): selection is EnginePrimitiveSelection =>
        isEnginePrimitiveSelection(selection) &&
        selection.entityId === event.data &&
        selection.primitiveType === 'face'
    )
  }
  return {
    artifactOrPlaneId: event.data,
    primitiveFaceSelection: primitiveFaceReference,
    kclManager: context.sketchModel,
    rustContext: context.rustContext,
    engineCommandManager: context.engineCommandManager,
    wasmInstance: context.wasmInstance,
    projectRef: context.projectRef,
  }
}
function existingSketchRequest(
  context: SketchResources,
  graph: ModelingMachineInput['geometry']['artifactGraph'],
  selectionRanges: Selections,
  event: Extract<
    ModelingMachineEvent,
    { type: 'Enter sketch' | 'Edit sketch solve' }
  >
) {
  if (event.type === 'Edit sketch solve') {
    return {
      artifactId: event.data.artifactId,
      kclManager: context.sketchModel,
      rustContext: context.rustContext,
      engineCommandManager: context.engineCommandManager,
      projectRef: context.projectRef,
    }
  }
  if (event.type === 'Enter sketch') {
    // Get artifact ID from selection
    const firstResolved = selectionRanges.graphSelections[0]
      ? resolveToCodeRef(selectionRanges.graphSelections[0], graph)
      : null
    const artifact = firstResolved?.artifact
    const sketchBlock = getSketchBlockForArtifact(artifact, graph)
    if (sketchBlock?.id && !sketchBlock.visualEditingDisabled) {
      return {
        artifactId: sketchBlock.id,
        kclManager: context.sketchModel,
        rustContext: context.rustContext,
        engineCommandManager: context.engineCommandManager,
        projectRef: context.projectRef,
      }
    }
  }
  return undefined
}
