import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import { createEditorContextBoundary } from '@src/lib/editors/contextBoundary'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { editorMatchContext, matchesEditor } from '@src/lib/editors/matching'
import type {
  EditorViewInstance,
  EditorViewBinding,
  EditorViewContribution,
  EditorViewState,
} from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'

/** A bound mode survives React remounts and switches; losing its match releases its resources. */
export function createEditorModes(
  presentation: EditorViewInstance,
  views: ReadonlySignal<readonly EditorViewContribution[]>,
  contextBoundary = createEditorContextBoundary()
) {
  const editor = presentation.editor
  const lifetime = createEditorCleanup()
  const choice = signal<string | undefined>(undefined)
  const options = computed(() => {
    const available = views.value
      .filter(
        (view) =>
          !editor.src.value ||
          matchesEditor(view.matches, editorMatchContext(editor))
      )
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    return {
      available,
      selected:
        available.find((view) => view.id === choice.value) ?? available[0],
    }
  })
  const instances = new Map<
    EditorViewContribution,
    { binding: EditorViewBinding; dispose: () => void }
  >()
  const bound = signal<
    { view: EditorViewContribution; binding: EditorViewBinding } | undefined
  >(undefined)
  const bindingRevision = signal(0)
  const additional = new Set<string>()
  function acquire(view: EditorViewContribution) {
    let instance = instances.get(view)
    if (!instance) {
      const resources = createEditorCleanup()
      let component: ReturnType<EditorViewContribution['bind']>
      try {
        component = contextBoundary.run(() =>
          view.bind({
            editor,
            instance: presentation,
            onDispose: (callback) =>
              resources.onDispose(() => contextBoundary.run(callback)),
          })
        )
      } catch (cause) {
        component = isErr(cause) ? cause : new Error(String(cause))
      }
      const binding: EditorViewBinding = isErr(component)
        ? { type: 'error', error: component }
        : { type: 'ready', Component: component }
      if (isErr(component)) resources.dispose()
      if (lifetime.closed) {
        resources.dispose()
        return
      }
      instance = { binding, dispose: resources.dispose }
      instances.set(view, instance)
    }
    return instance
  }
  let previousSource = editor.src.peek()
  let refreshing = false
  const refresh = () => {
    if (lifetime.closed || refreshing) return
    refreshing = true
    try {
      const available = options.peek().available
      // Unnamed buffers offer every mode before path-specific capabilities exist.
      // Retry failed bindings when a new path can supply those capabilities.
      const source = editor.src.peek()
      const sourceChanged = previousSource !== source
      previousSource = source
      for (const [view, instance] of instances) {
        const retry = sourceChanged && instance.binding.type === 'error'
        if (available.includes(view) && !retry) continue
        // Detach before invoking contributed cleanup, even if it fails.
        instances.delete(view)
        instance.dispose()
        if (lifetime.closed) return
      }
      for (const view of available) {
        if (additional.has(view.id)) acquire(view)
      }
      const { selected } = options.peek()
      if (!selected) {
        bound.value = undefined
        return
      }
      const instance = acquire(selected)
      if (!instance) return
      bound.value = { view: selected, binding: instance.binding }
    } finally {
      refreshing = false
      bindingRevision.value = bindingRevision.peek() + 1
    }
  }
  lifetime.onDispose(() => {
    const pending = [...instances.values()]
    instances.clear()
    for (const instance of pending) instance.dispose()
  })
  // Providers can dispatch CodeMirror effects, so never bind from its document update listener.
  let queued = false
  lifetime.onDispose(
    options.subscribe(() => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        refresh()
      })
    })
  )
  const state = computed<EditorViewState>(() => ({
    ...options.value,
    binding:
      bound.value?.view === options.value.selected
        ? (bound.value?.binding ?? { type: 'unbound' })
        : { type: 'unbound' },
  }))
  return {
    state,
    refresh,
    observeBinding: (id: string) =>
      computed(() => {
        void bindingRevision.value
        const view = options.value.available.find((item) => item.id === id)
        return view ? instances.get(view)?.binding : undefined
      }),
    bindMode: (id: string) => {
      if (additional.has(id)) return
      additional.add(id)
      refresh()
    },
    select: (id: string) => {
      if (options.peek().available.some((view) => view.id === id))
        choice.value = id
      refresh()
    },
    dispose: lifetime.dispose,
  }
}
