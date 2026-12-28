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
import { createModelingEditor } from '@src/lib/kcl/modeling/document'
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
      const { model, actor } = owner
      const { graphSelections } = selectionFromCodeRanges(
        ranges.map(([from, to]) => ({ from, to })),
        model.ast,
        model.artifactGraph,
        model.artifactIndex
      )
      actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'mirrorCodeMirrorSelections',
          selection: {
            graphSelections,
            otherSelections: model.isShiftDown
              ? actor.selection.peek().otherSelections
              : [],
          },
        },
      })
    },
    ...(isPlaywright()
      ? {
          playwrightModel: owner.model,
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
            kclManager: owner.model,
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
            model={owner.model}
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
        editor: createModelingEditor(owner.model),
        sketchToolbar: owner.sketchToolbar,
        sketchTool: () => owner.actor.activeTool.peek() ?? undefined,
        output: {
          get ast() {
            return owner.model.ast
          },
          get currentFileName() {
            return owner.model.currentFileName
          },
          hasErrors: owner.model.hasErrors,
          isExecutingSignal: owner.model.isExecutingSignal,
          export: (...args) => owner.model.rustContext.export(...args),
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
