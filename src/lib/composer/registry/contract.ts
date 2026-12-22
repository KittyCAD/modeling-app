import type { ComponentType } from 'react'
import { contract, Facet } from 'plankton'
import type { Extension } from '@codemirror/state'

export type Surface = 'palette' | 'inline' | 'conversation'
export interface ComposerAction {
  id: string
  label: string
  description?: string
  disabled?: boolean
  testId?: string
  explicit?: boolean
  message?: boolean
  run: (message: string) => boolean | undefined | Promise<boolean | undefined>
}
export interface ComposerInput {
  text: string
  surface: Surface
  insert: (from: number, to: number, value: string) => void
}
export interface ComposerBehavior {
  id: string
  extensions?: readonly Extension[]
  /** A dedicated menu owns its input, including Enter. No message fallback. */
  menu?: (input: ComposerInput) => readonly ComposerAction[] | undefined
  actions?: (input: ComposerInput) => readonly ComposerAction[]
  /** Presented after matches. An embedded input may supply its own bound destination. */
  fallback?: (input: ComposerInput) => readonly ComposerAction[]
  /** Resolve references on explicit submission. Suggestions never send text. */
  prepare?: (text: string) => Promise<string>
}
/** Inline controls own their UI and state. A control can return null on
 * surfaces where its command or message destination isn't available. */
export interface ComposerControl {
  id: string
  Component: ComponentType<{ surface: Surface; disabled: boolean }>
}
export const { composerControlsFacet, composerBehaviorsFacet } = contract({
  composerControlsFacet: new Facet<ComposerControl, readonly ComposerControl[]>(
    'composer.controls',
    (items) => items
  ),
  composerBehaviorsFacet: new Facet<
    ComposerBehavior,
    readonly ComposerBehavior[]
  >('composer.behaviors', (items) => items),
})
