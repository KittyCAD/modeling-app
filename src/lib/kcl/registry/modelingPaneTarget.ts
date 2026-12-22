import { signal } from '@preact/signals-core'
import { factory } from 'plankton'
import { areaGroupForTarget } from '@src/lib/editors/focus'
import {
  editorsService,
  type EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { observeService } from '@src/registry/inputs'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'

/** Remember Modeling pane interactions after focus moves into a menu or another editor. */
export function createModelingPaneTarget(
  projectViews: () => readonly EditorAreaGroup[],
  isModeling: (view: EditorAreaGroup) => boolean
) {
  const recent = signal<EditorAreaGroup[]>([])
  function remember(target: EventTarget | null) {
    const views = projectViews()
    const view = areaGroupForTarget(views, target)
    if (!view || !isModeling(view) || recent.peek()[0] === view) return
    recent.value = [
      view,
      ...recent
        .peek()
        .filter((other) => other !== view && views.includes(other)),
    ]
  }
  function track(event: Event) {
    remember(event.target)
  }
  return {
    start: () => {
      remember(document.activeElement)
      document.addEventListener('focusin', track, true)
      document.addEventListener('pointerdown', track, true)
      return () => {
        document.removeEventListener('focusin', track, true)
        document.removeEventListener('pointerdown', track, true)
        recent.value = []
      }
    },
    projectViews,
    modelingViews: () => projectViews().filter(isModeling),
    preferred(eligible: readonly EditorAreaGroup[]) {
      const modeling = eligible.filter(isModeling)
      const candidates = modeling.length ? modeling : eligible
      return (
        recent.value.find((view) => candidates.includes(view)) ??
        (candidates.length === 1 ? candidates[0] : undefined)
      )
    },
    forget(view: EditorAreaGroup) {
      recent.value = recent.peek().filter((other) => other !== view)
    },
  }
}

export const modelingPaneTarget = factory({
  dependencies: { editors: observeService(editorsService) },
  create: ({ editors }) => {
    const target = createModelingPaneTarget(
      () => editors.current.value?.areaGroupsForProject() ?? [],
      (view) =>
        editors.current.value?.areaState(view).value.selected?.id ===
        'kcl.modeling'
    )
    return { start: target.start, exports: target }
  },
})

/** Resolve the last used Modeling pane in this project after focus moves to chat or Commands. */
export const preferredModelingView = factory({
  dependencies: {
    target: modelingPaneTarget,
    models: observeService(modelingViewContextsService),
  },
  create: ({ target, models }) => ({
    exports: () => {
      const pane = target.preferred(target.modelingViews())
      return pane && models.current.peek()?.peek().get(pane)
    },
  }),
})
