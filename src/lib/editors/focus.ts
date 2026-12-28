import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'

// Several Area types can share one presentation. Only one can own its
// primary element, but every mounted surface needs a focus target.
const surfaces = new WeakMap<Node, EditorAreaGroup>()

export function attachEditorSurface(node: HTMLElement, view: EditorAreaGroup) {
  surfaces.set(node, view)
  return () => {
    surfaces.delete(node)
  }
}

/** Resolve the innermost mounted presentation, including Code surfaces hosted without a pane. */
export function areaGroupForTarget(
  views: readonly EditorAreaGroup[],
  target: EventTarget | null
): EditorAreaGroup | undefined {
  if (!(target instanceof Node)) return
  for (let node: Node | null = target; node; node = node.parentNode) {
    const surface = surfaces.get(node)
    if (surface && views.includes(surface)) return surface
    const instance = views.find(
      (view) =>
        view.element.peek() === node || view.codeView.peek()?.dom === node
    )
    if (instance) return instance
  }
}
