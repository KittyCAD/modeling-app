import type { ArtifactId } from '@src/lang/wasm'
import { selectionAfterCut } from '@src/lib/kcl/machine/selectionAfterCut'
import type { ModelingCommand } from '@src/lib/kcl/modeling/commands'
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
import { createModelingController } from '@src/lib/kcl/modeling/controller'
import type { ControllerActions } from '@src/lib/kcl/modeling/controller'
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
  controls: ControllerActions['controls']
  exportModel(
    request: ReturnType<typeof exportRequest>,
    signal: AbortSignal
  ): ReturnType<typeof exportModel>
  beginSketch: typeof beginSketch
  editSketch: typeof editSketch
  openSketch(
    input: Pick<
      SketchSolveInput,
      | 'selectionKeymap'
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
  const interaction = createModelingController(
    {
      controls: services.controls,
      hasGeometry: () => model.artifactGraph.size > 0,
      select: (selectionRanges, setSelections, click) =>
        changeSelection({
          selectionRanges,
          engineCommandManager: input.engineCommandManager,
          selectionEditor: input.selectionEditor,
          setSelections,
          click,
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
      editSketch: (selection, id, signal) =>
        services.editSketch({
          input: existingSketchRequest(
            input,
            model.artifactGraph,
            selection,
            id
          ),
          signal,
        }),
      beginSketch: (selection, id, signal) =>
        services.beginSketch({
          input: newSketchRequest(input, selection, id),
          signal,
        }),
      openSketch: (result, finished) =>
        services.openSketch(
          {
            selectionKeymap: input.selectionKeymap,

            sketchTools: input.sketchTools,
            initialSketchSolvePlane: result.plane,
            sketchId: result.sketchSolveId,
            initialSceneGraphDelta: result.initialSceneGraphDelta,
          },
          finished
        ),
      exitSketch: (newSketchSource) =>
        exitSketch({ input: { context: input }, newSketchSource }),
    },
    reportError
  )

  function canRun(type: string) {
    if (!interaction.idle.peek()) return false
    switch (type) {
      case 'Make':
      case 'Export':
        return !input.results.hasErrors() && input.results.ast.body.length > 0
      case 'Delete selection':
        return (
          !input.isCommandOpen?.() &&
          interaction.selection.peek().graphSelections.length > 0
        )
      default:
        return (
          type === 'Enter sketch' || type === 'Hide' || isLegacyCodemod(type)
        )
    }
  }

  // Dialog submissions carry the command name and its arguments together.
  // Capture the selection before starting work. A later pick belongs to
  // the next command, even if this one is still editing the source.
  async function runCommand(command: ModelingCommand) {
    if (!canRun(command.type)) return
    const selectionRanges = interaction.selection.peek()

    if (command.type === 'Enter sketch')
      return interaction.enterSketch(command.data)
    if (command.type === 'Export')
      return interaction.perform('output', (signal) =>
        services.exportModel(exportRequest(input, command), signal)
      )
    if (command.type === 'Make')
      return interaction.perform('output', (signal) =>
        makeModel({
          signal,
          current: captureOutput(),
          input: {
            ...command.data,
            rustContext,
            machineManager: input.machineManager,
          },
        })
      )
    if (command.type === 'Hide')
      return interaction.perform('editing', () =>
        hideGeometry({
          input: {
            data: command.data,
            kclManager: model,
            rustContext,
            wasmInstance,
          },
        })
      )
    if (command.type === 'Delete selection')
      return interaction.perform('editing', () =>
        deleteSelection({
          input: {
            selectionRanges,
            systemDeps: { kclManager: model, rustContext },
          },
        })
      )

    return interaction.perform('editing', async (signal) => {
      await applyLegacyCodemod({
        input: {
          event: command,
          kclManager: model,
          rustContext,
          wasmInstance,
        },
      })
      if (signal.aborted) return
      const current = interaction.selection.peek()
      const next = selectionAfterCut(command, selectionRanges, current)
      if (next !== current)
        interaction.select({
          selectionType: 'mirrorCodeMirrorSelections',
          selection: next,
        })
    })
  }
  const session = {
    ...interaction,
    canRun,
    runCommand,
    start() {
      interaction.start()
      return session
    },
  }
  return session
}
export type ModelingSession = ReturnType<typeof createModelingSession>

function exportRequest(
  context: Pick<
    ModelingMachineInput,
    'projectRef' | 'rustContext' | 'store'
  > & {
    results: Pick<ModelingMachineInput['results'], 'path' | 'currentFileName'>
  },
  event: Extract<ModelingCommand, { type: 'Export' }>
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
  plane: ArtifactId
) {
  const graphFaceSelection = selectionRanges.graphSelections.find(
    (candidate) =>
      candidate.engineEntityId === plane ||
      (candidate.entityRef?.type === 'face' &&
        candidate.entityRef.face_id === plane)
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
        selection.entityId === plane &&
        selection.primitiveType === 'face'
    )
  }
  return {
    artifactOrPlaneId: plane,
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
  id: ArtifactId | undefined
) {
  // The feature tree identifies a sketch directly. The toolbar starts from
  // a selected entity, which may belong to a sketch that cannot be edited.
  let artifactId = id
  if (artifactId === undefined) {
    const first = selectionRanges.graphSelections[0]
    if (!first) return
    const resolved = resolveToCodeRef(first, graph)
    const block = getSketchBlockForArtifact(resolved?.artifact, graph)
    if (!block?.id || block.visualEditingDisabled) return
    artifactId = block.id
  }
  return {
    artifactId,
    kclManager: context.sketchModel,
    rustContext: context.rustContext,
    engineCommandManager: context.engineCommandManager,
    projectRef: context.projectRef,
  }
}
