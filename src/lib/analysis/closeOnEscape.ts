import type { KeyboardEvent } from 'react'

export function closeOnEscape(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Escape') {
    return
  }
  event.stopPropagation()
  event.preventDefault()
  event.currentTarget.close()
}
