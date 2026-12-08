import type { ModulePath } from '@rust/kcl-lib/bindings/ModulePath'
import { effect, signal } from '@preact/signals-core'
import toast from 'react-hot-toast'

import type { KclManager } from '@src/lang/KclManager'
import type { ResolvedNamedView } from '@rust/kcl-lib/bindings/ResolvedNamedView'
import {
  applyNamedViewCamera,
  onCameraMoved,
} from '@src/lib/kclNamedViewCamera'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { reportRejection } from '@src/lib/trap'
import { getKclDefaultViewName } from '@src/lib/wasm_lib_wrapper'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type { StateFrom } from 'xstate'

export type ActivationTarget =
  | { kind: 'kclDefault' } // `kclDefault` is computed, so it carries no artifact.
  | { kind: 'declared'; view: ResolvedNamedView }

const activeVisibilityLoads = new WeakMap<KclManager, symbol>()

export function isSketchSessionOpen(
  state: StateFrom<typeof modelingMachine> | null | undefined
): boolean {
  return (
    state?.matches('Sketch') === true ||
    state?.matches('sketchSolveMode') === true
  )
}

type DeclaredViewIdentity = {
  name: string
  moduleKey: string | undefined
}

export type ActiveView = DeclaredViewIdentity | 'kclDefault'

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

export function moduleKeyOf(path: ModulePath | undefined): string | undefined {
  if (path === undefined) {
    return undefined
  }

  return path.type === 'Main' ? 'Main' : `${path.type}:${path.value}`
}

export function isSameView(
  left: ActiveView | null,
  right: ActiveView | null
): boolean {
  if (
    left === null ||
    right === null ||
    left === 'kclDefault' ||
    right === 'kclDefault'
  ) {
    return left === right
  }

  return left.name === right.name && left.moduleKey === right.moduleKey
}

export async function activateNamedView({
  target,
  kclManager,
}: {
  target: ActivationTarget
  kclManager: KclManager
}): Promise<void> {
  if (
    !kclManager.sceneInfra.localRenderer &&
    !kclManager.engineCommandManager.isReady
  ) {
    return
  }

  const batch = kclManager.execState.namedViews?.batch
  if (target.kind === 'declared' && !batch?.namedViews.includes(target.view)) {
    return
  }

  const currentTarget = await applyVisibility(target, kclManager)
  if (!currentTarget) return

  await applyAndTrackCamera(currentTarget, kclManager)
  if (currentTarget.kind === 'declared') {
    installReapplyEffect(kclManager)
  }

  activeViewSignal.value =
    currentTarget.kind === 'kclDefault'
      ? 'kclDefault'
      : {
          name: currentTarget.view.info.name,
          moduleKey: moduleKeyOf(currentTarget.view.info.modulePath),
        }
}

async function applyAndTrackCamera(
  target: ActivationTarget,
  kclManager: KclManager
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
        settingsActor: kclManager.systemDeps.settings,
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

export function startTrackingActiveViewCamera(kclManager: KclManager): void {
  stopTrackingActiveViewCamera()
  stopCameraChangeListener = onCameraMoved(
    kclManager.sceneInfra.camControls,
    () => {
      const hadActiveView = activeViewSignal.peek() !== null
      resetNamedViewSession()
      if (
        !hadActiveView ||
        (!kclManager.sceneInfra.localRenderer &&
          !kclManager.engineCommandManager.isReady)
      )
        return

      applyVisibility({ kind: 'kclDefault' }, kclManager).catch(reportRejection)
    }
  )
}

async function applyVisibility(
  target: ActivationTarget,
  kclManager: KclManager
): Promise<ActivationTarget | undefined> {
  const visibility =
    target.kind === 'declared'
      ? target.view.visibility
      : kclManager.execState.namedViews?.batch.defaultView
  if (visibility === undefined) return target

  let hidden = new Map(Object.entries(visibility))
  const renderer = kclManager.sceneInfra.localRenderer
  const engine = kclManager.engineCommandManager
  if (!renderer) {
    await engine.setObjectsHidden(hidden)
    return target
  }

  const missingViewportObjects = () => {
    const missing = renderer.getMissingVisibleObjects(hidden)
    const { artifactGraph } = kclManager.execState
    // The viewport GLB omits standalone helixes and GD&T annotations.
    for (const id of missing.keys()) {
      const type = artifactGraph.get(id)?.type
      if (type === 'helix' || type === 'gdtAnnotation') {
        missing.delete(id)
      }
    }
    return missing
  }

  let missing = missingViewportObjects()
  if (missing.size === 0 && !activeVisibilityLoads.has(kclManager)) {
    renderer.setObjectsHidden(hidden)
    return target
  }

  const finishActivity = engine.trackExecution()
  const load = Symbol()
  activeVisibilityLoads.set(kclManager, load)
  const isCurrent = () =>
    activeVisibilityLoads.get(kclManager) === load &&
    renderer === kclManager.sceneInfra.localRenderer
  try {
    const ready = await kclManager.ensureEngineModel()
    if (!isCurrent()) return
    if (!ready) {
      throw new Error('Could not connect to load geometry for this view')
    }

    // Reconnecting can re-execute the model with new IDs.
    const batch = kclManager.execState.namedViews?.batch
    if (!batch) return
    if (target.kind === 'declared') {
      const { name, modulePath } = target.view.info
      const view = batch.namedViews.find(
        ({ info }) =>
          info.name === name &&
          moduleKeyOf(info.modulePath) === moduleKeyOf(modulePath)
      )
      if (!view) return
      target = { kind: 'declared', view }
    }
    hidden = new Map(
      Object.entries(
        target.kind === 'declared' ? target.view.visibility : batch.defaultView
      )
    )
    missing = missingViewportObjects()
    if (missing.size > 0) {
      const isCurrentBatch = () =>
        isCurrent() && batch === kclManager.execState.namedViews?.batch
      await engine.setObjectsHidden(missing)
      if (!isCurrentBatch()) return
      await renderer.refreshVisibleObjects()
      if (!isCurrentBatch()) return
      if (renderer.getMissingVisibleObjects(missing).size > 0) {
        throw new Error('Could not load geometry for this named view')
      }
    }

    renderer.setObjectsHidden(hidden)
    return target
  } finally {
    if (activeVisibilityLoads.get(kclManager) === load) {
      activeVisibilityLoads.delete(kclManager)
    }
    finishActivity()
  }
}

/** Installs the effect that reapplies the active view after each execution. */
function installReapplyEffect(kclManager: KclManager): void {
  if (stopReapplyEffect !== null) {
    return
  }

  let lastAppliedGeneration = kclManager.engineSceneGenerationSignal.peek()

  stopReapplyEffect = effect(() => {
    const generation = kclManager.engineSceneGenerationSignal.value
    // reapplyActiveView does nothing while a sketch is open, so wait for it to close.
    const sketchOpen = isSketchSessionOpen(kclManager.modelingStateSignal.value)
    if (generation === lastAppliedGeneration || sketchOpen) {
      return
    }

    lastAppliedGeneration = generation
    // The activation that woke the model applies the restored visibility.
    if (!activeVisibilityLoads.has(kclManager)) {
      reapplyActiveView(kclManager).catch(reportRejection)
    }
  })
}

async function reapplyActiveView(kclManager: KclManager): Promise<void> {
  const context = reapplyContext(kclManager)
  if (context === null) {
    return
  }

  const { active, view } = context

  if (view === undefined) {
    await fallBackToKclDefault({
      active,
      kclManager,
    })
    return
  }

  await applyVisibility({ kind: 'declared', view }, kclManager)
}

export async function reapplyActiveViewAfterReconnect(
  kclManager: KclManager,
  { restoreCamera = true }: { restoreCamera?: boolean } = {}
): Promise<boolean> {
  const context = reapplyContext(kclManager)
  if (context === null) {
    return false
  }

  const { active, view } = context

  if (view === undefined) {
    return fallBackToKclDefault({
      active,
      kclManager,
      restoreCamera,
    })
  }

  const target = await applyVisibility({ kind: 'declared', view }, kclManager)
  if (!target || !restoreCamera) {
    return false
  }
  await applyAndTrackCamera(target, kclManager)

  return true
}

function reapplyContext(kclManager: KclManager): {
  active: DeclaredViewIdentity
  view: ResolvedNamedView | undefined
} | null {
  const active = activeViewSignal.peek()

  if (
    active === null ||
    active === 'kclDefault' ||
    (!kclManager.sceneInfra.localRenderer &&
      !kclManager.engineCommandManager.isReady) ||
    kclManager.errors.length > 0 ||
    isSketchSessionOpen(kclManager.modelingState)
  ) {
    return null
  }

  const execution = kclManager.execState.namedViews
  if (execution === null) return null

  const { batch, filenames } = execution
  const view = batch.namedViews.find(
    ({ info }) =>
      info.name === active.name &&
      moduleKeyOf(info.modulePath) === active.moduleKey
  )
  // A resolution failure can leave the active view present without a usable result.
  if (
    view === undefined &&
    batch.failures.some((failure) => {
      const path = filenames[failure.moduleId]
      return (
        failure.name === active.name &&
        (path === undefined || moduleKeyOf(path) === active.moduleKey)
      )
    })
  ) {
    return null
  }

  return { active, view }
}

async function fallBackToKclDefault({
  active,
  kclManager,
  restoreCamera = true,
}: {
  active: DeclaredViewIdentity
  kclManager: KclManager
  restoreCamera?: boolean
}): Promise<boolean> {
  if (!(await applyVisibility({ kind: 'kclDefault' }, kclManager))) return false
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
