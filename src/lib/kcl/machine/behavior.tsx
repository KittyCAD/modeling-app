import { selectCommand } from '@src/lib/commandUtils'
import type { SourceRange } from '@src/lang/wasm'
import { selectionFromCodeRanges } from '@src/lib/selections'
import { isPlaywright } from '@src/lib/isPlaywright'
import { createModelingEditor } from '@src/lib/kcl/modeling/document'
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
import { fitToolbar } from '@src/lib/kcl/machine/fitToolbar'

export function machinePresentation(
  owner: MachineModelingOwner,
  context: ModelingBehaviorContext
) {
  const { revealSource, featureTreeFiles, openModeling } = context
  // Scope lookups to this presentation. Other tabs can have identical toolbars.
  let toolbar: HTMLDivElement | null = null
  function toolbarRef(element: HTMLDivElement | null) {
    toolbar = element
    const cleanup = fitToolbar(element)
    return () => {
      if (toolbar === element) toolbar = null
      cleanup?.()
    }
  }
  const FeatureTree =
    revealSource && featureTreeFiles && openModeling
      ? ({ execution }: { execution: ModelingFeatureTreeExecution }) => (
          <Suspense fallback={null}>
            <ModelingFeatureTree
              {...props}
              owner={owner}
              context={context}
              revealSource={revealSource}
            />
          </Suspense>
        )
      : undefined
  return {
    FeatureTree,
    zookeeperModel: {
      model: owner.model,
      sketchToolbar: owner.sketchToolbar,
      sketchActivity: owner.sketchActivity,
      sketchControl(event: 'entered' | 'exited') {
        if (event === 'entered' && owner.sketchDisabledReason()) return
        const id = event === 'entered' ? 'sketch' : 'sketch-exit'
        const label = event === 'entered' ? 'Start Sketch' : 'Exit Sketch'
        const button = toolbar?.querySelector<HTMLButtonElement>(
          `button[data-onboarding-id="${id}"]`
        )
        if (!button?.isConnected) return
        // These slots can also hold Edit Sketch or Cancel Sketch.
        if (button.getAttribute('aria-label') !== label)
          return new Error(label + ' is not the current toolbar action.')
        if (
          button.matches(':disabled') ||
          button.closest('[aria-disabled="true"]')
        )
          return new Error(label + ' is disabled.')
        const box = button.getBoundingClientRect()
        if (
          !box.width ||
          !box.height ||
          button.checkVisibility?.({ opacityProperty: true }) === false
        )
          return
        const hit = button.ownerDocument.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2
        )
        if (button.contains(hit)) return button
      },
      signal: owner.signal,
      selection: computed(
        () => owner.modelingSnapshot.value.context.selectionRanges
      ),
    },
    Component: () => (
      <MachineModelingView
        owner={owner}
        context={context}
        toolbarRef={toolbarRef}
      />
    ),
    NamedViews: ({ views }: { views: ModelingNamedViews }) => (
      <Suspense fallback={null}>
        <ModelingNamedViewsPanel
          owner={owner}
          context={context}
          views={views}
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
        editor: createModelingEditor(owner.model),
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
