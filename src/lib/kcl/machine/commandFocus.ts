interface CommandSource {
  activate: () => void
  deactivate: () => void
}

/** The viewport and its side panels share one command source. A panel must
 * not deactivate the viewport when focus moves between them or the panel closes. */
export function createModelingCommandFocus(
  source: CommandSource,
  preserveFocus: () => boolean
) {
  const surfaces = new Set<HTMLElement>()
  const activate = () => source.activate()
  // Undo can remove a focused toolbar button. Keep shortcuts until another
  // control takes focus, even while focus falls back to the document body.
  const focusChanged = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof Node)) return
    for (const surface of surfaces) {
      if (surface.contains(target)) return activate()
    }
    if (!preserveFocus()) source.deactivate()
  }

  return (element: HTMLElement) => {
    surfaces.add(element)
    const document = element.ownerDocument
    document.addEventListener('focusin', focusChanged)
    element.addEventListener('pointerdown', activate, { capture: true })
    if (element.contains(document.activeElement)) activate()
    return () => {
      surfaces.delete(element)
      element.removeEventListener('pointerdown', activate, { capture: true })
      if (surfaces.size === 0) {
        document.removeEventListener('focusin', focusChanged)
        source.deactivate()
      }
    }
  }
}
