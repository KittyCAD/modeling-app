import type { Signal } from '@preact/signals-core'
import { createContext } from 'react'

/** A frame and its annotation surface belong to the same visible viewer for the active editor. */
export interface AreaCapture {
  target: HTMLElement
  capture(): string
}
export const AreaCaptureContext = createContext<
  | {
      editorId: symbol
      source: Signal<AreaCapture | undefined>
    }
  | undefined
>(undefined)
