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
import { bindModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'

import { modelingSelectionActions } from '@src/lib/kcl/machine/selectionActions'

export function machinePresentation(
  owner: MachineModelingOwner,
  context: ModelingBehaviorContext
) {
  const { revealSource, featureTreeFiles, openModeling } = context
  const FeatureTree =
    revealSource && featureTreeFiles && openModeling
      ? ({
          execution,
          browser,
        }: {
          execution: ModelingFeatureTreeExecution
          browser?: boolean
        }) => (
          <Suspense fallback={null}>
            <ModelingFeatureTree
              owner={owner}
              execution={execution}
              browser={browser}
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
    Component: () => <MachineModelingView owner={owner} context={context} />,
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
