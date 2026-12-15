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
  moduleKeyOf,
  type ActivationTarget,
  type ActiveView,
} from '@src/lib/kclNamedViewActivation'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { reportRejection } from '@src/lib/trap'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import toast from 'react-hot-toast'

/** The Modeling tab retains its active view while its execution or scene is replaced. */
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
  const pending = signal(false)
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

  function findDeclaredView({
    active,
    execState,
  }: {
    active: Exclude<ActiveView, 'kclDefault'>
    execState: Target['result']
  }) {
    return execState.namedViews?.batch.namedViews.find(
      ({ info }) =>
        info.name === active.name &&
        moduleKeyOf(info.modulePath) === active.moduleKey
    )
  }
  function stopTracking() {
    stopCamera?.()
    stopCamera = undefined
  }
  function clear() {
    version++
    pending.value = false
    active.value = null
    stopTracking()
  }
  function track(current: Target) {
    stopTracking()
    stopCamera = onCameraMoved(current.infra.camControls, () => {
      if (active.peek() === null) return
      clear()
      const latest = target.peek()
      if (latest?.scene === current.scene) {
        run(latest, { kind: 'kclDefault' }, { camera: false, select: false })
      }
    })
  }
  function run(
    current: Target,
    view: ActivationTarget,
    options: { camera: boolean; select: boolean; missing?: string }
  ) {
    const request = ++version
    const stillCurrent = () =>
      !stopped && request === version && target.peek() === current
    pending.value = true
    queue = queue
      .then(async () => {
        if (!stillCurrent()) return
        if (options.camera) stopTracking()
        const visibility =
          view.kind === 'declared'
            ? view.view.visibility
            : current.result.namedViews?.batch.defaultView
        if (visibility)
          await current.engine.setObjectsHidden(
            new Map(Object.entries(visibility))
          )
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
            `The view “${options.missing}” is no longer in this program.`
          )
      })
      .catch(reportRejection)
      .finally(() => {
        if (request === version) pending.value = false
        if (stillCurrent()) track(current)
      })
  }

  const stop = effect(() => {
    const scene = resource.value
    const current = target.value
    const previous = last.peek()
    if (!current) {
      if (previous?.scene !== scene) stopTracking()
      return
    }
    if (
      previous?.scene === current.scene &&
      previous.sources === current.sources
    )
      return
    last.value = current
    const selected = active.peek()
    if (!selected || selected === 'kclDefault') {
      track(current)
      return
    }
    const view = findDeclaredView({
      active: selected,
      execState: current.result,
    })
    run(current, view ? { kind: 'declared', view } : { kind: 'kclDefault' }, {
      camera: !view || previous?.scene !== current.scene,
      select: true,
      missing: view ? undefined : selected.name,
    })
  })
  return {
    active,
    execution: computed(() => last.value?.result),
    ready: computed(() => !!target.value && !pending.value),
    activate: (requested: ActivationTarget) => {
      const current = target.peek()
      if (!current || stopped || pending.peek()) return
      if (requested.kind === 'kclDefault') {
        run(current, requested, { camera: true, select: true })
        return
      }
      const view = findDeclaredView({
        active: {
          name: requested.view.info.name,
          moduleKey: moduleKeyOf(requested.view.info.modulePath),
        },
        execState: current.result,
      })
      if (view)
        run(current, { kind: 'declared', view }, { camera: true, select: true })
    },
    clear,
    dispose: () => {
      stopped = true
      stop()
      clear()
    },
  }
}

export type ModelingNamedViews = ReturnType<typeof createModelingNamedViews>
