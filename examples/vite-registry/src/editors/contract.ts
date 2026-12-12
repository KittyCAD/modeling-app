import type { ReadonlySignal } from '@preact/signals-core'
import type { Extension, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { service } from '../core/architecture.ts'
import type { FileResource } from '../file-system/contract.ts'
import { matcherFacet } from '../core/matching.ts'

export interface EditorSource {
  readonly src: string
  readonly contents: string
  readonly languageId?: string
  readonly mediaType?: string
}

export type EditorMatcher = '*' | `.${string}` | ((source: EditorSource) => boolean)

export interface Editor {
  readonly src: string
  readonly contents: ReadonlySignal<string>
  readonly languageId: ReadonlySignal<string | undefined>
  readonly signal: AbortSignal
  dispatch(spec: TransactionSpec): void
  undo(): boolean
  redo(): boolean
}

export interface EditorCapability {
  readonly id: string
  readonly matches: EditorMatcher
  setup(host: { editor: Editor; onDispose(dispose: () => void): void }): void | Error
}

export interface CodeEditorExtension {
  readonly id: string
  readonly matches: EditorMatcher
  readonly extensions: Extension | ((host: { editor: Editor; view: EditorView }) => Extension | Promise<Extension>)
}

export interface EditorLanguage {
  readonly id: string
  readonly matches: EditorMatcher
  readonly priority?: number
}

export function matchesEditor(matcher: EditorMatcher, source: EditorSource) {
  if (typeof matcher === 'function') return matcher(source)
  const basename = source.src.split('/').at(-1) ?? ''
  const offset = basename.lastIndexOf('.')
  return matcher === '*' || (offset > 0 && basename.slice(offset).toLowerCase() === matcher.toLowerCase())
}

export interface EditorFormatter {
  readonly id: string
  readonly matches: EditorMatcher
  format(text: string, signal: AbortSignal): Promise<string>
}

export const editorFormatters = matcherFacet<EditorFormatter>()
export const editorCapabilities = matcherFacet<EditorCapability>()
export const codeEditorExtensions = matcherFacet<CodeEditorExtension>()
export const editorLanguages = matcherFacet<EditorLanguage>()

export const editorBuffers = service<{ open(file: FileResource): Promise<Editor> }>('Editor buffers')
