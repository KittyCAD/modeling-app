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
  import('@src/lib/featureTree/ModelingFeatureTree').then(
    ({ ModelingFeatureTree }) => ({
      default: ModelingFeatureTree,
    })
  )
)
import type { ModelingFeatureTreeExecution } from '@src/lib/featureTree/modelingExecution'
const ModelingNamedViewsPanel = lazy(() =>
  import('@src/lib/kcl/namedViews/ModelingNamedViewsPanel').then(
    ({ ModelingNamedViewsPanel }) => ({
      default: ModelingNamedViewsPanel,
    })
  )
)
const BodiesContents = lazy(() =>
  import('@src/lib/featureTree/BodiesPane').then(({ BodiesContents }) => ({
    default: BodiesContents,
  }))
)
const ModelingZookeeper = lazy(() =>
  import('@src/lib/zookeeper/components/ModelingZookeeper').then(
    ({ ModelingZookeeper }) => ({
      default: ModelingZookeeper,
    })
  )
)
const DebugContents = lazy(() =>
  import('@src/lib/kcl/debug/DebugContents').then(({ DebugContents }) => ({
    default: DebugContents,
  }))
)
import { bindModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'

import { modelingSelectionActions } from '@src/lib/kcl/machine/selectionActions'

export function machinePresentation(
  owner: MachineModelingOwner,
  context: ModelingBehaviorContext
) {
  const { revealSource, featureTreeFiles, openModeling } = context
  const FeatureTree =
    revealSource && featureTreeFiles && openModeling
      ? ({ execution }: { execution: ModelingFeatureTreeExecution }) => (
          <Suspense fallback={null}>
            <ModelingFeatureTree
              owner={owner}
              execution={execution}
              context={context}
              capabilities={{
                reveal: revealSource,
                files: featureTreeFiles,
                openModeling,
              }}
            />
          </Suspense>
        )
      : undefined
  return {
    FeatureTree,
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
    Zookeeper: () => (
      <ModelingZookeeper owner={owner} editor={context.editor} />
    ),
    Component: () => <MachineModelingView owner={owner} context={context} />,
    NamedViews: ({ views }: { views: ModelingNamedViews }) => (
      <Suspense fallback={null}>
        <ModelingNamedViewsPanel
          owner={owner}
          context={context}
          views={views}
        />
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
    selectionActions: computed(() => modelingSelectionActions(owner, context)),
    attachCommands: (viewport: HTMLElement) =>
      bindModelingCommandFocus(
        viewport,
        owner.commandSource,
        () => !owner.commands.actor.getSnapshot().matches('Closed')
      ),
  }
}

/** Keep the manager, actors, command actor, and native ownership inside the legacy adapter. */
export function machineBehavior(
  host: MachineModelingHost,
  context: ModelingBehaviorContext
): ModelingBehavior {
  return {
    error: host.error,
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
