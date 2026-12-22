import type { Props } from '@src/lib/composer/Composer'
import type { commandForm } from '@src/lib/composer/resolveForm'
import type { ComponentType } from 'react'
import { contract, Facet, service } from 'plankton'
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
export interface ArgumentRenderer {
  id: string
  Component: ComponentType<{
    props: {
      id: string
      name: string
      required: boolean
      'aria-describedby'?: string
      'data-testid': string
    }
    field: ReturnType<typeof commandForm>['fields'][number]
    update: (value: unknown) => void
  }>
}
/** Inline controls own their UI and state. A control can return null on
 * surfaces where its command or message destination isn't available. */
export interface ComposerControl {
  id: string
  Component: ComponentType<{ surface: Surface; disabled: boolean }>
}
export const {
  composerControlsFacet,
  composerBehaviorsFacet,
  composerInputsFacet,
} = contract({
  composerControlsFacet: new Facet<ComposerControl, readonly ComposerControl[]>(
    'composer.controls',
    (items) => items
  ),
  composerInputsFacet: new Facet<ArgumentRenderer, readonly ArgumentRenderer[]>(
    'composer.inputs',
    (items) => items
  ),
  composerBehaviorsFacet: new Facet<
    ComposerBehavior,
    readonly ComposerBehavior[]
  >('composer.behaviors', (items) => items),
})

/** A host retains its draft and owns delivery when embedding the shared input. */
export type InlineComposer = ComponentType<Partial<Omit<Props, 'behaviors'>>>
export const inlineComposerService = service<{
  Input: InlineComposer
  hasOpenForm(): boolean
  registerForm(): () => void
}>('composer.inline')
