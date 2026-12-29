import { useSignalEffect } from '@preact/signals-react'
import { projectSearchFocusRequest } from '@src/lib/searchFocusRequests'
import { useRef } from 'react'

export function useProjectSearchFocus() {
  const input = useRef<HTMLInputElement>(null)
  const lastRequest = useRef(projectSearchFocusRequest.peek())
  useSignalEffect(() => {
    const request = projectSearchFocusRequest.value
    if (request === lastRequest.current) return
    lastRequest.current = request
    const field = input.current
    if (!field?.isConnected) return

    // A workspace can contain multiple Design and Libraries Areas.
    const doc = field.ownerDocument
    const area = doc.activeElement?.closest('[data-area-id]')
    const target =
      area?.querySelector('[data-project-search]') ??
      doc.querySelector('[data-project-search]')
    if (field === target) field.focus()
  })
  return input
}
