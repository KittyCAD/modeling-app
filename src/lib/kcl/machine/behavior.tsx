import { selectCommand } from '@src/lib/commandUtils'
import type { SourceRange } from '@src/lang/wasm'
import { selectionFromCodeRanges } from '@src/lib/selections'
import { isPlaywright } from '@src/lib/isPlaywright'
import { createModelingEditor } from '@src/lib/kcl/modeling/document'
import { editNumericParameter } from '@src/lib/kcl/modeling/editNumericParameter'
import { computed } from '@preact/signals-core'
import type {
  ModelingBehavior,
  ModelingBehaviorContext,
} from '@src/lib/kcl/modeling/behavior'
import {
  createMachineModelingHost,
  type MachineModelingHost,
  type MachineModelingOwner,
} from '@src/lib/kcl/machine/host'
import { lazy, Suspense } from 'react'
import type { ModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { useSignals } from '@preact/signals-react/runtime'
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
              ? actor.getSnapshot().context.selectionRanges.otherSelections
              : [],
          },
        },
      })
    },
    ...(isPlaywright() ? { playwrightModel: owner.model } : {}),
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
            actor: owner.actor,
            context: owner.modelingSnapshot.value.context,
            send: owner.scene.sceneInfra.modelingSend,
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
            state={owner.modelingSnapshot.value}
            send={scene.sceneInfra.modelingSend}
            ready={ready}
          />
        </Suspense>
      )
    },
    pickingEnabled: computed(
      () => !owner.modelingSnapshot.value.matches('sketchSolveMode')
    ),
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
        activateCommands: owner.commandSource.activate,
        getModelingCommand: (name: string) =>
          owner.signal.aborted
            ? undefined
            : owner.toolbarCommands
                .peek()
                .find(
                  (candidate) =>
                    candidate.groupId === 'modeling' &&
                    candidate.name === name &&
                    !candidate.disabled
                ),
        getNumericParameterNames: () =>
          owner.model.operations.flatMap((operation) =>
            operation.type === 'VariableDeclaration' &&
            operation.value.type === 'Number'
              ? [operation.name]
              : []
          ),
        editNumericParameter: async (request) => {
          const command = owner.toolbarCommands
            .peek()
            .find(
              (candidate) =>
                candidate.groupId === 'code' &&
                candidate.name === 'parameter.edit' &&
                !candidate.disabled
            )
          if (!command || owner.signal.aborted)
            return new Error(
              'Open an editable model before editing a parameter.'
            )
          if (!owner.commands.actor.getSnapshot().matches('Closed'))
            return new Error(
              'Finish the current command before editing a parameter.'
            )
          return editNumericParameter(
            owner.model,
            command,
            {
              ...request,
              beforeApply: () => {
                if (owner.signal.aborted)
                  return new Error(
                    'The selected editor is no longer available.'
                  )
                if (!owner.commands.actor.getSnapshot().matches('Closed'))
                  return new Error(
                    'Finish the current command before editing a parameter.'
                  )
                return request.beforeApply?.()
              },
            },
            context.awaitNativeExecution
          )
        },
        editor: createModelingEditor(owner.model),
        sketchToolbar: owner.sketchToolbar,
        sketchTool: () =>
          owner.modelingSnapshot.peek().context.sketchSolveToolName ??
          undefined,
        signal: owner.signal,
        selectionRanges: computed(
          () => owner.modelingSnapshot.value.context.selectionRanges
        ),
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
