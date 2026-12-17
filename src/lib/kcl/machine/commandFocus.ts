interface CommandSource {
  activate: () => void
  deactivate: () => void
}

/** The focused viewport supplies commands; an open palette or dialog retains its invoking view. */
export function bindModelingCommandFocus(
  element: HTMLElement,
  source: CommandSource,
  preserveFocus: () => boolean
) {
  const activate = () => source.activate()
  // Undo can remove a focused toolbar button. Keep the viewport's shortcuts
  // until another control takes focus, even while focus falls back to body.
  const focusChanged = (event: FocusEvent) => {
    if (!(event.target instanceof Node)) return
    if (element.contains(event.target)) activate()
    else if (!preserveFocus()) source.deactivate()
  }
  element.ownerDocument.addEventListener('focusin', focusChanged)
  element.addEventListener('pointerdown', activate, { capture: true })
  if (element.contains(element.ownerDocument.activeElement)) activate()
  return () => {
    element.ownerDocument.removeEventListener('focusin', focusChanged)
    element.removeEventListener('pointerdown', activate, { capture: true })
    source.deactivate()
  }
}
