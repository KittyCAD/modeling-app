import type { Signal } from '@preact/signals-core'
import { createContext } from 'react'

export const HomePreviewContext = createContext(false)

export const HomePreviewDesignActionContext = createContext<
  (() => void) | undefined
>(undefined)

/** A frame and its annotation surface belong to the same visible Modeling viewer. */
export interface PreviewCapture {
  target: HTMLElement
  capture(): string
}
export const HomePreviewCaptureContext = createContext<
  | {
      editorId: symbol
      source: Signal<PreviewCapture | undefined>
    }
  | undefined
>(undefined)
