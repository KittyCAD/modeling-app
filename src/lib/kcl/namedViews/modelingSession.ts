import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import {
  onCameraMoved,
  applyNamedViewCamera,
} from '@src/lib/kclNamedViewCamera'
import {
  applyNamedViewVisibility,
  resolveActiveNamedView,
  moduleKeyOf,
  type ActivationTarget,
  type ActiveView,
} from '@src/lib/kcl/namedViews/activation'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { reportRejection } from '@src/lib/trap'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import toast from 'react-hot-toast'

/** Each Modeling tab remembers which named view to reapply when KCL runs again or the scene changes. */
export function createModelingNamedViews({
  resource,
  execution,
  sketchOpen,
  settingsActor,
}: {
  resource: ReadonlySignal<KclSceneResource | undefined>
  execution: ReadonlySignal<KclViewExecutionState>
  sketchOpen: () => boolean
  settingsActor: SettingsActorType
}) {
  const active = signal<ActiveView | null>('kclDefault')
  const last = signal<ReturnType<typeof readTarget>>(undefined)
  let version = 0
  let stopped = false
  let stopCamera: (() => void) | undefined
  let queue = Promise.resolve()

  function readTarget() {
    const scene = resource.value
    const infra = scene?.sceneInfra
    const engine = scene?.machineInput?.manager
    const sources = scene?.runtime.sources.value
    if (
      !scene ||
      !infra ||
      !engine ||
      !sources ||
      !scene.isConnected() ||
      scene.runtime.failed.value ||
      scene.runtime.executing.value ||
      execution.value.running ||
      execution.value.stale ||
      sketchOpen()
    )
      return
    return { scene, infra, engine, sources, result: scene.runtime.state.value }
  }
  const target = computed(readTarget)
  type Target = NonNullable<ReturnType<typeof readTarget>>
  type Options = { camera: boolean; select: boolean; missing?: string }
  type Request = { current: Target; view: ActivationTarget; options: Options }
  const pending = signal<Request>()
  let waiting: Request | undefined

  // A Modeling tab keeps its selection across renderer remounts. An execution
  // can replace every object ID, so resolve the identity against the new batch.
  const stopVisibility = effect(() => {
    const scene = resource.value
    const host = scene?.localHost
    if (!scene || !host) return
    const visibility = () => {
      // The renderer draws the new geometry before annotation layout finishes.
      // An export during that interval must use the requested view.
      const requested = waiting ?? pending.peek()
      if (requested && requested.current === target.peek()) {
        return requested.view.kind === 'declared'
          ? requested.view.view.visibility
          : undefined
      }
      const selected = active.peek()
      if (!selected || selected === 'kclDefault') return
      return resolveActiveNamedView(
        selected,
        scene.runtime.state.peek().namedViews
      )?.view?.visibility
    }
    host.activeViewVisibility = visibility
    return () => {
      if (host.activeViewVisibility === visibility)
        host.activeViewVisibility = undefined
    }
  })

  function stopTracking() {
    stopCamera?.()
    stopCamera = undefined
  }
  function clear() {
    version++
    waiting = undefined
    pending.value = undefined
    active.value = null
    stopTracking()
  }
  function leaveView(scene: KclSceneResource) {
    if (active.peek() === null) return
    clear()
    const current = target.peek()
    if (current?.scene === scene) {
      run(current, { kind: 'kclDefault' }, { camera: false, select: false })
    }
  }
  function track(current: Target) {
    stopTracking()
    stopCamera = onCameraMoved(current.infra.camControls, () =>
      leaveView(current.scene)
    )
  }
  function run(current: Target, view: ActivationTarget, options: Options) {
    const request = ++version
    const host = current.scene.localHost
    const renderer = host?.viewRenderer?.peek()
    if (host && !renderer) {
      // A click can mount the viewport. Fit the camera after its first draw.
      if (options.camera) stopTracking()
      waiting = { current, view, options }
      pending.value = undefined
      return
    }
    waiting = undefined
    const stillCurrent = () =>
      !stopped &&
      request === version &&
      target.peek() === current &&
      host?.viewRenderer?.peek() === renderer
    pending.value = { current, view, options }
    queue = queue
      .then(async () => {
        if (!stillCurrent()) return
        if (options.camera) stopTracking()
        const visibility =
          view.kind === 'declared'
            ? view.view.visibility
            : current.result.namedViews?.batch.defaultView
        if (renderer) {
          if (visibility) await renderer.setViewVisibility(visibility)
        } else {
          await applyNamedViewVisibility(visibility, (hidden) =>
            current.engine.setObjectsHidden(hidden)
          )
        }
        if (!stillCurrent()) return
        if (options.camera) {
          if (view.kind === 'declared') {
            await applyNamedViewCamera({
              camera: view.view.cameraIntent,
              sceneInfra: current.infra,
            })
          } else {
            await resetCameraPosition({
              sceneInfra: current.infra,
              settingsActor,
            })
          }
        }
        if (!stillCurrent()) return
        if (options.select) {
          active.value =
            view.kind === 'kclDefault'
              ? 'kclDefault'
              : {
                  name: view.view.info.name,
                  moduleKey: moduleKeyOf(view.view.info.modulePath),
                }
        }
        if (options.missing)
          toast.error(
            `The view "${options.missing}" is no longer in this program.`
          )
      })
      .catch(reportRejection)
      .finally(() => {
        if (request === version) pending.value = undefined
        if (stillCurrent()) track(current)
      })
  }

  const stop = effect(() => {
    const scene = resource.value
    const current = target.value
    const renderer = scene?.localHost?.viewRenderer?.value
    if (waiting && waiting.current !== current) waiting = undefined
    // Track manual camera movement only after the initial fit completes.
    if (scene?.localHost?.framingCamera?.value) {
      stopTracking()
      return
    }
    const previous = last.peek()
    if (!current) {
      if (previous?.scene !== scene) stopTracking()
      return
    }
    // An edit publishes its mock graph and resolved cameras separately for the same source.
    last.value = current
    if (waiting) {
      if (renderer) {
        const { view, options } = waiting
        run(current, view, options)
      }
      return
    }
    const selected = active.peek()
    // A camera move can clear the view while execution is invalid. Undo can
    // then reuse the GLB with the old view's visibility still applied.
    if (
      !selected &&
      renderer &&
      !pending.peek() &&
      current.result.namedViews?.batch.namedViews.length
    ) {
      run(current, { kind: 'kclDefault' }, { camera: false, select: false })
      return
    }
    if (
      previous?.scene === current.scene &&
      previous.sources === current.sources &&
      previous.result.namedViews === current.result.namedViews
    ) {
      if (!stopCamera && active.peek() && !pending.peek()) track(current)
      return
    }
    if (!selected || selected === 'kclDefault') {
      track(current)
      return
    }
    const resolved = resolveActiveNamedView(selected, current.result.namedViews)
    if (!resolved) {
      track(current)
      return
    }
    const { view } = resolved
    run(current, view ? { kind: 'declared', view } : { kind: 'kclDefault' }, {
      camera: !view || previous?.scene !== current.scene,
      select: true,
      missing: view ? undefined : selected.name,
    })
  })
  return {
    active,
    execState: computed(() => last.value?.result),
    ready: computed(() => !!target.value && !pending.value),
    activate: (requested: ActivationTarget) => {
      const current = target.peek()
      if (!current || stopped || pending.peek()) return
      if (
        requested.kind === 'declared' &&
        !current.result.namedViews?.batch.namedViews.includes(requested.view)
      ) {
        return
      }
      run(current, requested, { camera: true, select: true })
    },
    resetForEdit: () => {
      // Clearing the selection makes local exports use Default View immediately.
      const scene = resource.peek()
      if (scene?.localHost) leaveView(scene)
      else clear()
    },
    dispose: () => {
      stopped = true
      stop()
      stopVisibility()
      clear()
    },
  }
}

export type ModelingNamedViews = ReturnType<typeof createModelingNamedViews>
