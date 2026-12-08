import type { KeyboardEvent } from 'react'

export function submitPromptOnEnter(event: KeyboardEvent, submit: () => void) {
  if (
    event.key !== 'Enter' ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.shiftKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return
  }

  event.preventDefault()
  if (!event.repeat) submit()
}
