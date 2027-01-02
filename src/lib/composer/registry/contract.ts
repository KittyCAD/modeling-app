import type { SourceRangePrompt } from '@kittycad/lib'
/** Resolve a pinned selection against the same sources sent with the prompt. */
export type SourceReference = (source: {
  current_files: Record<string, number[]>
  active_file?: string
}) => Promise<SourceRangePrompt[] | Error>
import type { Operation } from '@src/lib/commands/operation'
import type { Props } from '@src/lib/composer/Composer'
import type { commandForm } from '@src/lib/composer/resolveForm'
import type { Command } from '@src/lib/commandTypes'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ComponentType, ReactNode } from 'react'
import { contract, Facet, service } from 'plankton'
import type { Extension } from '@codemirror/state'

export type Surface = 'palette' | 'inline' | 'conversation'
/** The menu lists available actions. Only a contextual match earns a place
 * above the input. Changing the target makes a dismissed action relevant again. */
export interface ComposerShortcut {
  id: string
  label: string
  run: () => void
  suggestion?: { target: string; priority: number }
}

export interface ComposerAction {
  id: string
  label: string
  description?: string
  disabled?: boolean
  testId?: string
  explicit?: boolean
  message?: boolean
  run: (
    message: string,
    attachments?: PromptAttachments
  ) => boolean | undefined | Promise<boolean | undefined>
}
export interface ComposerInput {
  commands?: {
    options: readonly Command[]
    currentOptions?: () => readonly Command[]
    steps: readonly {
      command?: Command
      argument?: { key: string; value: string }
    }[]
    disabled: (command: Command) => boolean
    choose: (
      command: Command,
      defaults?: Record<string, unknown>
    ) => 'form' | undefined
  }
  attach?: (files: File[]) => void
  hasFiles?: boolean
  text: string
  surface: Surface
  insert: (from: number, to: number, value: string) => void
}
/** The host owns where a message goes. A destination never enters the draft
 * or the outgoing attachments. Only a switchable host can offer a picker. */
export type ComposerDestination =
  | { kind: 'fixed'; label: string; description: string }
  | {
      kind: 'selectable'
      label?: string
      menuLabel: string
      renderPicker: (close: () => void) => ReactNode
    }

/** The destination supplies its active document context. Only message actions receive pins. */
export interface PromptAttachments {
  files: File[]
  references: readonly SourceReference[]
}

export interface AttachmentTools {
  pick: (accept?: string) => void
  attach: (files: File[]) => void
}

/** The invoking Composer owns the draft. Cancel returns no file. */
export type AttachmentCommand = Omit<Command, 'operation'> & {
  id: string
  displayName: string
  operation: Operation<unknown, File | undefined>
}

/** A mode can contribute any combination of manual and reactive attachment sources.
 * Keep the revision stable until the underlying selection changes. */
export interface ComposerAttachmentSource {
  command?: AttachmentCommand
  id: string
  menu?: {
    label: string
    run: (tools: AttachmentTools) => void | Promise<void>
  }
  drop?: {
    accepts: (types: readonly string[]) => boolean
    read: (data: DataTransfer) => File[] | Promise<File[]>
  }
  automatic?: (
    context: EditorAreaGroup | undefined,
    surface: Surface
  ) =>
    | ({
        revision: unknown
        label: string
      } & ({ file: File } | { text: string } | { reference: SourceReference }))
    | undefined
}

/** Composer can offer a reference. Its contributor owns expansion on send. */
export interface ComposerReference {
  token: string
  descriptions: readonly string[]
}

export interface ComposerBehavior {
  surface?: Surface
  references?: readonly ComposerReference[]
  attachmentContext?: () => EditorAreaGroup | undefined
  preview?: (file: File, pasted: boolean) => ReactNode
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
  composerAttachmentsFacet,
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
  composerAttachmentsFacet: new Facet<
    ComposerAttachmentSource,
    readonly ComposerAttachmentSource[]
  >('composer.attachments', (items) => items),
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
