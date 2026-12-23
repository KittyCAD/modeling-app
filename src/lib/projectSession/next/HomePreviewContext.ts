import { createContext } from 'react'
import { signal, type Signal, useSignal } from '@preact/signals-react'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { Arrangement } from '@src/lib/workspaces/layout'

export const HomePreviewContext = createContext(false)

export type ToolbarMode = 'compact' | 'expanded' | 'hidden'
export const HomeToolbarContext = createContext<
  Signal<ToolbarMode> | undefined
>(undefined)

// Remember the file's mode only for the lifetime of this Home tab.
const toolbarModes = new WeakMap<
  Arrangement,
  WeakMap<Editor, Signal<ToolbarMode>>
>()

export function useHomeToolbarMode(editor: Editor, arrangement?: Arrangement) {
  const local = useSignal<ToolbarMode>('hidden')
  if (!arrangement) return local
  let modes = toolbarModes.get(arrangement)
  if (!modes) {
    modes = new WeakMap()
    toolbarModes.set(arrangement, modes)
  }
  let mode = modes.get(editor)
  if (!mode) {
    mode = signal<ToolbarMode>('hidden')
    modes.set(editor, mode)
  }
  return mode
}

export const HomePreviewActionsContext = createContext<{
  arrangement?: Arrangement
  projectReadOnly?: boolean
  openDesign?: (source: string) => void
  openArea?: (id: string) => void
}>({})
