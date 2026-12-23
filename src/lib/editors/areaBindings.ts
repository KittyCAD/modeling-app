import type { AreaConfig } from '@src/lib/workspaces/layout'
import {
  computed,
  signal,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core'
import { createEditorContextBoundary } from '@src/lib/editors/contextBoundary'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { editorMatchContext, matchesEditor } from '@src/lib/editors/matching'
import type {
  EditorAreaGroup,
  EditorAreaBinding,
  EditorAreaContribution,
  EditorAreaState,
} from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'

/** A bound Area survives React remounts and switches; losing its match releases its resources. */
export function createAreaBindings(
  presentation: EditorAreaGroup,
  areas: ReadonlySignal<readonly EditorAreaContribution[]>,
  contextBoundary = createEditorContextBoundary()
) {
  const editor = presentation.editor
  const lifetime = createEditorCleanup()
  const choice = signal<string | undefined>(undefined)
  const options = computed(() => {
    const input = editorMatchContext(editor)
    const available = areas.value
      .filter((area) => !editor.src.value || matchesEditor(area.matches, input))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    const keys = new Map<EditorAreaContribution, unknown>()
    for (const area of available) {
      keys.set(area, area.bindingKey?.(input))
    }
    return {
      keys,
      available,
      selected:
        available.find((area) => area.id === choice.value) ?? available[0],
    }
  })
  const instances = new Map<
    EditorAreaContribution,
    { key: unknown; binding: EditorAreaBinding; dispose: () => void }
  >()
  const bound = signal<
    { area: EditorAreaContribution; binding: EditorAreaBinding } | undefined
  >(undefined)
  const bindingRevision = signal(0)
  const additional = new Set<string>()
  // Settings belong to a placement, even if a plugin replaces the provider for its Area.
  const settingsByArea = new Map<
    string,
    { config: Signal<AreaConfig>; workspaceId: Signal<string | undefined> }
  >()
  function settingsFor(id: string) {
    let settings = settingsByArea.get(id)
    if (!settings) {
      settings = {
        config: signal<AreaConfig>(),
        workspaceId: signal<string>(),
      }
      settingsByArea.set(id, settings)
    }
    return settings
  }
  function acquire(area: EditorAreaContribution) {
    let instance = instances.get(area)
    if (!instance) {
      const key = options.peek().keys.get(area)
      const resources = createEditorCleanup()
      let component: ReturnType<EditorAreaContribution['bind']>
      try {
        component = contextBoundary.run(() =>
          area.bind({
            ...settingsFor(area.id),
            editor,
            instance: presentation,
            onDispose: (callback) =>
              resources.onDispose(() => contextBoundary.run(callback)),
          })
        )
      } catch (cause) {
        component = isErr(cause) ? cause : new Error(String(cause))
      }
      const binding: EditorAreaBinding = isErr(component)
        ? { type: 'error', error: component }
        : { type: 'ready', Component: component }
      if (isErr(component)) resources.dispose()
      if (lifetime.closed) {
        resources.dispose()
        return
      }
      instance = { key, binding, dispose: resources.dispose }
      instances.set(area, instance)
    }
    return instance
  }
  let refreshing = false
  const refresh = () => {
    if (lifetime.closed || refreshing) return
    refreshing = true
    try {
      const { available, keys } = options.peek()
      for (const [area, instance] of instances) {
        if (keys.has(area) && Object.is(instance.key, keys.get(area))) continue
        // Detach before invoking contributed cleanup, even if it fails.
        instances.delete(area)
        instance.dispose()
        if (lifetime.closed) return
      }
      for (const area of available) {
        if (additional.has(area.id)) acquire(area)
      }
      const { selected } = options.peek()
      if (!selected) {
        bound.value = undefined
        return
      }
      const instance = acquire(selected)
      if (!instance) return
      bound.value = { area: selected, binding: instance.binding }
    } finally {
      refreshing = false
      bindingRevision.value = bindingRevision.peek() + 1
    }
  }
  lifetime.onDispose(() => {
    const pending = [...instances.values()]
    instances.clear()
    settingsByArea.clear()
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
  const state = computed<EditorAreaState>(() => ({
    available: options.value.available,
    selected: options.value.selected,
    binding:
      bound.value?.area === options.value.selected
        ? (bound.value?.binding ?? { type: 'unbound' })
        : { type: 'unbound' },
  }))
  return {
    state,
    refresh,
    observeBinding: (id: string) =>
      computed(() => {
        void bindingRevision.value
        const area = options.value.available.find((item) => item.id === id)
        return area ? instances.get(area)?.binding : undefined
      }),
    bindArea: (id: string, settings?: AreaConfig, workspace?: string) => {
      const { config, workspaceId } = settingsFor(id)
      if (settings) config.value = settings
      if (workspace) workspaceId.value = workspace
      if (!additional.has(id)) {
        additional.add(id)
        refresh()
      }
      return () => {
        if (settings && config.peek() === settings) config.value = undefined
        if (workspace && workspaceId.peek() === workspace)
          workspaceId.value = undefined
      }
    },
    select: (id: string) => {
      if (options.peek().available.some((area) => area.id === id))
        choice.value = id
      refresh()
    },
    dispose: lifetime.dispose,
  }
}
