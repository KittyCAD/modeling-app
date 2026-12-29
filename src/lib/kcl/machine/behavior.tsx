import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { SourceRange } from '@src/lang/wasm'
import { selectCommand } from '@src/lib/commandUtils'
import { isPlaywright } from '@src/lib/isPlaywright'
import {
  createMachineModelingHost,
  type MachineModelingHost,
  type MachineModelingOwner,
} from '@src/lib/kcl/machine/host'
import type {
  ModelingBehavior,
  ModelingBehaviorContext,
} from '@src/lib/kcl/modeling/behavior'
import type { ModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { selectionFromCodeRanges } from '@src/lib/selections'
import { lazy, Suspense } from 'react'

const MachineModelingView = lazy(() =>
  import('@src/lib/kcl/machine/View').then(({ MachineModelingView }) => ({
    default: MachineModelingView,
  }))
)
const ModelingFeatureTree = lazy(() =>
  import('@src/lib/kcl/featureTree/ModelingFeatureTree').then(
    ({ ModelingFeatureTree }) => ({
      default: ModelingFeatureTree,
    })
  )
)

import type { ModelingFeatureTreeProps } from '@src/lib/kcl/featureTree/editorView'

const BodiesContents = lazy(() =>
  import('@src/lib/kcl/featureTree/BodiesPane').then(({ BodiesContents }) => ({
    default: BodiesContents,
  }))
)
const ModelingNamedViewsPanel = lazy(() =>
  import('@src/lib/kcl/namedViews/ModelingNamedViewsPanel').then(
    ({ ModelingNamedViewsPanel }) => ({
      default: ModelingNamedViewsPanel,
    })
  )
)
const DebugContents = lazy(() =>
  import('@src/lib/kcl/debug/DebugContents').then(({ DebugContents }) => ({
    default: DebugContents,
  }))
)

import { modelingSelectionActions } from '@src/lib/kcl/machine/selectionActions'

export function machinePresentation(
  owner: MachineModelingOwner,
  context: ModelingBehaviorContext
) {
  const { revealSource } = context
  return {
    importFile: (path: string) => {
      // Files owns focus when a user accepts a preview. Resolve Import against
      // the Modeling view that will receive the new source statement.
      owner.commandSource.activate()
      selectCommand(owner.commands.actor, {
        name: 'Import',
        groupId: 'code',
        argDefaultValues: { path },
      })
    },
    selectSource: (ranges: readonly SourceRange[]) => {
      const { results, actor } = owner
      const { graphSelections } = selectionFromCodeRanges(
        ranges.map(([from, to]) => ({ from, to })),
        results.ast,
        results.artifactGraph,
        results.artifactIndex
      )
      actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'mirrorCodeMirrorSelections',
          selection: {
            graphSelections,
            otherSelections: owner.isShiftDown
              ? actor.selection.peek().otherSelections
              : [],
          },
        },
      })
    },
    ...(isPlaywright()
      ? {
          playwrightModel: playwrightModel(owner),
          playwrightRefreshSource: owner.refreshSource,
        }
      : {}),
    activateCommands: owner.commandSource.activate,
    FeatureTree: revealSource
      ? (props: ModelingFeatureTreeProps) => (
          <Suspense fallback={null}>
            <ModelingFeatureTree
              {...props}
              owner={owner}
              context={context}
              revealSource={revealSource}
            />
          </Suspense>
        )
      : undefined,
    Component: () => <MachineModelingView owner={owner} context={context} />,
    Bodies: function ModelingBodies() {
      useSignals()
      return (
        <BodiesContents
          host={{
            kclManager: owner.featureTree,
            actions: owner.tree,
            readOnly: context.editor.readOnly.value,
          }}
        />
      )
    },
    NamedViews: (props: {
      views: ModelingNamedViews
      showModeling: () => boolean
    }) => (
      <Suspense fallback={null}>
        <ModelingNamedViewsPanel owner={owner} context={context} {...props} />
      </Suspense>
    ),
    Debug: function ModelingDebug() {
      useSignals()
      const scene = owner.scene
      const ready =
        context.scene.value === scene &&
        !scene.runtime.executing.value &&
        !scene.runtime.failed.value
      return (
        <Suspense fallback={null}>
          <DebugContents
            model={debugInputs(owner)}
            commands={owner.commands}
            selection={
              owner.actor.selection.value.graphSelections[0]?.codeRef?.range
            }
            send={owner.send}
            ready={ready}
          />
        </Suspense>
      )
    },
    pickingEnabled: computed(() => !owner.actor.sketching.value),
    modelExportActions: owner.modelExportActions,
    offerCommandsInPalette: owner.commandSource.offerInPalette,
    selectionActions: computed(() => modelingSelectionActions(owner, context)),
    attachCommands: owner.attachCommandFocus,
  }
}

/** Keep the manager, actors, command actor, and native ownership inside the legacy adapter. */
export function machineBehavior(
  host: MachineModelingHost,
  context: ModelingBehaviorContext
): ModelingBehavior {
  return {
    error: host.error,
    document: computed(() => {
      const owner = host.owner.value
      if (!owner) return
      return {
        editor: owner.editor,
        activateSketchTool: owner.activateSketchTool,
        sketchTool: () => owner.actor.activeTool.peek() ?? undefined,
        output: {
          get ast() {
            return owner.results.ast
          },
          get currentFileName() {
            return owner.results.currentFileName
          },
          hasErrors: owner.results.hasErrors,
          isExecutingSignal: owner.results.isExecutingSignal,
          export: (...args) => owner.rust.export(...args),
        },
        signal: owner.signal,
        references: {
          lookup: owner.fields,
          replace: (previous, next) => {
            if (
              host.owner.peek() !== owner ||
              owner.signal.aborted ||
              !owner.actor.idle.peek() ||
              owner.actor.selection.peek() !== previous ||
              owner.activeDialog.peek()
            )
              return
            owner.send({
              type: 'Set selection',
              data: { selectionType: 'completeSelection', selection: next },
            })
          },
        },
        selectionRanges: owner.actor.selection,
      }
    }),
    presentation: computed(() => {
      const owner = host.owner.value
      return owner ? machinePresentation(owner, context) : undefined
    }),
    closeDialog: host.closeDialog,
    dispose: host.dispose,
  }
}

export function createMachineBehavior(
  context: ModelingBehaviorContext,
  deps: Parameters<typeof createMachineModelingHost>[1]
) {
  return machineBehavior(
    createMachineModelingHost(() => context, deps),
    context
  )
}

/** The browser tests observe this view and intercept writes on its real source. */
export function playwrightModel({
  results,
  fields,
  source,
  execution,
  rust,
}: MachineModelingOwner) {
  return {
    path: results.path,
    get diagnostics() {
      return results.diagnostics
    },
    get code() {
      return results.code
    },
    get isExecuting() {
      return results.isExecuting
    },
    get lastSuccessfulCode() {
      return results.lastSuccessfulCode
    },
    get controller() {
      return fields.controller
    },
    hasErrors: results.hasErrors,
    engineCommandManager: fields.engineCommandManager,
    sceneInfra: fields.sceneInfra,
    rustContext: rust,
    source,
    flushPendingEditorExecution: execution.flush,
  }
}

function debugInputs(
  owner: Pick<
    MachineModelingOwner,
    'results' | 'fields' | 'source' | 'entities' | 'isShiftDown'
  >
) {
  const { results, fields, source, entities } = owner
  return {
    get ast() {
      return results.ast
    },
    get artifactGraph() {
      return results.artifactGraph
    },
    get artifactIndex() {
      return results.artifactIndex
    },
    get errors() {
      return results.errors
    },
    get execState() {
      return results.execState
    },
    get operationsByModule() {
      return results.operationsByModule
    },
    execStateSignal: results.execStateSignal,
    get isShiftDown() {
      return owner.isShiftDown
    },
    engineCommandManager: fields.engineCommandManager,
    wasmInstancePromise: fields.wasmInstancePromise,
    sceneInfra: fields.sceneInfra,
    sceneEntitiesManager: entities,
    source: {
      get highlightRange() {
        return source.highlightRange
      },
      selectRange: source.selectRange.bind(source),
      setHighlightRange: source.setHighlightRange.bind(source),
    },
  }
}
