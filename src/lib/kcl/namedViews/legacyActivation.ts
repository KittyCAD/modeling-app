import {
  applyNamedViewVisibility,
  moduleKeyOf,
  resolveActiveNamedView,
  type ActivationTarget,
  type ActiveView,
  type DeclaredViewIdentity,
} from '@src/lib/kcl/namedViews/activation'
import { effect, signal } from '@preact/signals-core'
import toast from 'react-hot-toast'

import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import type { ResolvedNamedView } from '@rust/kcl-lib/bindings/ResolvedNamedView'
import type { ExecState } from '@src/lang/wasm'
import {
  applyNamedViewCamera,
  onCameraMoved,
} from '@src/lib/kclNamedViewCamera'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { reportRejection } from '@src/lib/trap'
import { getKclDefaultViewName } from '@src/lib/wasm_lib_wrapper'

/**
 * The active view, or null when no view is selected.
 */
export const activeViewSignal = signal<ActiveView | null>('kclDefault')

let stopReapplyEffect: (() => void) | null = null
let stopCameraChangeListener: (() => void) | null = null

export function resetNamedViewSession(): void {
  stopReapplyEffect?.()
  stopReapplyEffect = null
  stopTrackingActiveViewCamera()
  activeViewSignal.value = null
}

export async function activateNamedView({
  target,
  kclManager,
}: {
  target: ActivationTarget
  kclManager: NamedViewModel
}): Promise<void> {
  if (!kclManager.engineCommandManager.isReady) {
    return
  }

  const batch = kclManager.execState.namedViews?.batch
  if (target.kind === 'declared' && !batch?.namedViews.includes(target.view)) {
    return
  }

  await applyVisibility(
    target.kind === 'declared' ? target.view.visibility : batch?.defaultView,
    kclManager
  )

  await applyAndTrackCamera(target, kclManager)
  if (target.kind === 'declared') {
    installReapplyEffect(kclManager)
  }

  activeViewSignal.value =
    target.kind === 'kclDefault'
      ? 'kclDefault'
      : {
          name: target.view.info.name,
          moduleKey: moduleKeyOf(target.view.info.modulePath),
        }
}

async function applyAndTrackCamera(
  target: ActivationTarget,
  kclManager: NamedViewModel
): Promise<void> {
  // Applying or restoring a named view must not count as navigating away.
  stopTrackingActiveViewCamera()
  try {
    if (target.kind === 'declared') {
      await applyNamedViewCamera({
        camera: target.view.cameraIntent,
        sceneInfra: kclManager.sceneInfra,
      })
    } else {
      await resetCameraPosition({
        sceneInfra: kclManager.sceneInfra,
        settingsActor: kclManager.rustContext.settingsActor,
      })
    }
  } finally {
    startTrackingActiveViewCamera(kclManager)
  }
}

export function stopTrackingActiveViewCamera(): void {
  stopCameraChangeListener?.()
  stopCameraChangeListener = null
}

export function startTrackingActiveViewCamera(
  kclManager: NamedViewModel
): void {
  stopTrackingActiveViewCamera()
  stopCameraChangeListener = onCameraMoved(
    kclManager.sceneInfra.camControls,
    () => {
      const hadActiveView = activeViewSignal.peek() !== null
      resetNamedViewSession()
      if (!hadActiveView || !kclManager.engineCommandManager.isReady) return

      applyVisibility(
        kclManager.execState.namedViews?.batch.defaultView,
        kclManager
      ).catch(reportRejection)
    }
  )
}

async function applyVisibility(
  visibility: ResolvedNamedView['visibility'] | undefined,
  kclManager: NamedViewModel
): Promise<void> {
  await applyNamedViewVisibility(visibility, (hidden) =>
    kclManager.engineCommandManager.setObjectsHidden(hidden)
  )
}

function installReapplyEffect(kclManager: NamedViewModel): void {
  if (stopReapplyEffect !== null) {
    return
  }

  let lastAppliedGeneration = kclManager.engineSceneGenerationSignal.peek()

  stopReapplyEffect = effect(() => {
    const generation = kclManager.engineSceneGenerationSignal.value
    // reapplyActiveView does nothing while a sketch is open, so wait for it to close.
    const sketchOpen = kclManager.controller?.sketching.value === true
    if (generation === lastAppliedGeneration || sketchOpen) {
      return
    }

    lastAppliedGeneration = generation
    reapplyActiveView(kclManager).catch(reportRejection)
  })
}

async function reapplyActiveView(kclManager: NamedViewModel): Promise<void> {
  const context = reapplyContext(kclManager)
  if (context === null) {
    return
  }

  const { active, batch, view } = context

  if (view === undefined) {
    await fallBackToKclDefault({
      active,
      visibility: batch.defaultView,
      kclManager,
    })
    return
  }

  await applyVisibility(view.visibility, kclManager)
}

export async function reapplyActiveViewAfterReconnect(
  kclManager: NamedViewModel,
  { restoreCamera = true }: { restoreCamera?: boolean } = {}
): Promise<boolean> {
  const context = reapplyContext(kclManager)
  if (context === null) {
    return false
  }

  const { active, batch, view } = context

  if (view === undefined) {
    return fallBackToKclDefault({
      active,
      visibility: batch.defaultView,
      kclManager,
      restoreCamera,
    })
  }

  await applyVisibility(view.visibility, kclManager)
  if (!restoreCamera) {
    return false
  }
  await applyAndTrackCamera({ kind: 'declared', view }, kclManager)

  return true
}

function reapplyContext(kclManager: NamedViewModel): {
  active: DeclaredViewIdentity
  batch: NonNullable<ExecState['namedViews']>['batch']
  view: ResolvedNamedView | undefined
} | null {
  const active = activeViewSignal.peek()

  if (
    active === null ||
    active === 'kclDefault' ||
    !kclManager.engineCommandManager.isReady ||
    kclManager.errors.length > 0 ||
    kclManager.controller?.sketching.value === true
  ) {
    return null
  }

  const resolved = resolveActiveNamedView(
    active,
    kclManager.execState.namedViews
  )
  return resolved && { active, ...resolved }
}

async function fallBackToKclDefault({
  active,
  visibility,
  kclManager,
  restoreCamera = true,
}: {
  active: DeclaredViewIdentity
  visibility: ResolvedNamedView['visibility']
  kclManager: NamedViewModel
  restoreCamera?: boolean
}): Promise<boolean> {
  await applyVisibility(visibility, kclManager)
  if (restoreCamera) {
    await applyAndTrackCamera({ kind: 'kclDefault' }, kclManager)
    activeViewSignal.value = 'kclDefault'
  } else {
    resetNamedViewSession()
  }

  const fallback = restoreCamera
    ? `Showing ${getKclDefaultViewName()}.`
    : 'Keeping the current camera.'
  toast.error(
    `The view "${active.name}" is no longer in this program. ${fallback}`
  )

  return restoreCamera
}

type NamedViewModel = Pick<
  InteractionInputs,
  'engineCommandManager' | 'rustContext'
> &
  Pick<SceneInput, 'sceneInfra'> &
  ControllerTarget &
  Pick<ModelingResults, 'engineSceneGenerationSignal' | 'errors' | 'execState'>
