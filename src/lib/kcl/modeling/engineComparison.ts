import {
  batch,
  computed,
  effect,
  signal,
  untracked,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type {
  EditorViewInstance,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import { isErr, reportRejection, trap } from '@src/lib/trap'

type Camera = Pick<KclSceneResource, 'snapshotCamera' | 'restoreCamera'>

/** Only the last interacted viewport drives the link. Applying a pose also emits
 * a camera event, and streamed views can acknowledge it several frames later. */
export function linkCameras(
  cameras: readonly [Camera, Camera],
  subscribe: (index: 0 | 1, change: () => void) => () => void,
  driver: ReadonlySignal<0 | 1>
) {
  let disposed = false
  let pending = false
  let dirty = false
  const sync = () => {
    if (disposed) return
    if (pending) {
      dirty = true
      return
    }
    const from = driver.peek()
    pending = true
    void cameras[from === 0 ? 1 : 0]
      .restoreCamera(cameras[from].snapshotCamera())
      .catch((error) => {
        if (!disposed) reportRejection(error)
      })
      .finally(() => {
        pending = false
        if (dirty) {
          dirty = false
          sync()
        }
      })
  }
  const stop = ([0, 1] as const).map((index) =>
    subscribe(index, () => {
      if (driver.peek() === index) sync()
    })
  )
  sync()
  return () => {
    disposed = true
    for (const unsubscribe of stop) unsubscribe()
  }
}

type View = {
  override: Signal<string | undefined>
  session: KclSession
  pair: Signal<Pair | undefined>
}
type Pair = {
  linked: Signal<boolean>
  drive: (view: View) => void
  dispose: () => void
}

function compare(first: View, second: View) {
  const linked = signal(true)
  const driver = signal<0 | 1>(0)
  const stop = effect(() => {
    if (!linked.value) return
    const a = first.session.resource.value
    const b = second.session.resource.value
    if (!a || !b) return
    const left = a.sceneInfra?.camControls.cameraChange
    const right = b.sceneInfra?.camControls.cameraChange
    if (!left || !right) return
    return untracked(() =>
      linkCameras(
        [a, b],
        (index, change) => (index === 0 ? left : right).add(change),
        driver
      )
    )
  })
  const pair: Pair = {
    linked,
    drive: (view) => {
      driver.value = view === first ? 0 : 1
    },
    dispose: () => {
      stop()
      first.pair.value = undefined
      second.pair.value = undefined
    },
  }
  first.pair.value = second.pair.value = pair
}

/** A view override is local to its mode lifetime. Project-wide services such
 * as Zookeeper still follow the configured engine, independent of pane focus. */
export function createEngineViews() {
  const views = new WeakMap<EditorViewInstance, View>()
  return (
    instance: EditorViewInstance,
    editors: EditorsService,
    session: KclSession,
    override: View['override'],
    current: ReadonlySignal<string>,
    options: ReadonlySignal<readonly { id: string; label: string }[]>
  ) => {
    const view: View = { session, override, pair: signal(undefined) }
    views.set(instance, view)
    const other = computed(() =>
      options.value.find((option) => option.id !== current.value)
    )
    return {
      options,
      current,
      override,
      other,
      topology: computed(
        () => session.resource.value?.localHost?.topology?.value
      ),
      linked: computed(() => view.pair.value?.linked.value),
      activate: () => view.pair.peek()?.drive(view),
      toggleLink: () => {
        const pair = view.pair.peek()
        if (pair) pair.linked.value = !pair.linked.peek()
      },
      compare: () => {
        const target = other.peek()
        if (!target || view.pair.peek()) return
        batch(() => {
          const sibling = editors.createView(
            instance.editor,
            'kcl.modeling',
            instance
          )
          if (isErr(sibling)) return trap(sibling)
          const next = views.get(sibling)
          if (!next) {
            trap(editors.closeView(sibling.id))
            return trap(new Error('Unable to open a second Modeling view'))
          }
          override.value = current.peek()
          next.override.value = target.id
          compare(view, next)
        })
      },
      close: () => trap(editors.closeView(instance.id)),
      dispose: () => {
        views.delete(instance)
        view.pair.peek()?.dispose()
      },
    }
  }
}

export type EngineView = ReturnType<ReturnType<typeof createEngineViews>>
