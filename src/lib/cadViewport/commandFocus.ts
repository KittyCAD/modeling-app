import { signal } from '@preact/signals-core'

/** Keep the originating viewport while the command palette takes focus. */
export function createViewportFocus<T>(preserveFocus: () => boolean) {
  type Target = { element: HTMLElement; readScene: () => T | undefined }
  const focused = signal<Target | undefined>(undefined)
  const attach = (element: HTMLElement, readScene: Target['readScene']) => {
    const registration = { element, readScene }
    const update = () => {
      const target = element.ownerDocument.activeElement
      const editing = target?.closest(
        'input, textarea, select, [contenteditable]'
      )
      if (target && element.contains(target) && !editing) {
        focused.value = registration
      } else if (focused.peek() === registration) {
        focused.value = undefined
      }
    }
    element.addEventListener('focusin', update)
    // During focusout activeElement can still be the old node. relatedTarget
    // identifies whether focus stays inside this viewport.
    const blur = (event: FocusEvent) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !element.contains(event.relatedTarget)
      ) {
        if (focused.peek() === registration && !preserveFocus())
          focused.value = undefined
      }
    }
    element.addEventListener('focusout', blur)
    update()
    return () => {
      element.removeEventListener('focusin', update)
      element.removeEventListener('focusout', blur)
      if (focused.peek() === registration) focused.value = undefined
    }
  }
  return {
    attach,
    focused,
    releaseIfOutside: () => {
      const target = focused.peek()
      if (
        target &&
        !target.element.contains(target.element.ownerDocument.activeElement)
      )
        focused.value = undefined
    },
  }
}
