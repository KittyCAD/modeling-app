import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { inputs, observe, observeService } from '@src/registry/inputs'
import type {
  ChangeSet,
  EditorState,
  Extension,
  Transaction,
  TransactionSpec,
} from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { ReadonlySignal } from '@preact/signals-core'
import type {
  EditorMatcher,
  EditorSourceContext,
} from '@src/lib/editors/matching'
import { contract, Facet, service } from 'plankton'
import type { ComponentType } from 'react'

/**
 * One completed document update, delivered once to Code views, saving, and other
 * subscribers. Committing an interactive edit or undoing it can require several
 * CodeMirror transactions before the document and its history reach their final state.
 * This notification belongs to the editor contract independently of KclManager.
 */
export interface EditorUpdate {
  /**
   * Ordered CodeMirror transactions, including effects used by specialized
   * consumers. The legacy modeling adapter interprets checkpoint effects here;
   * that interpretation belongs to the adapter. Read `state` for the final
   * document and history, rather than a transaction's intermediate state.
   */
  readonly transactions: readonly Transaction[]
  /** The resulting shared document and undo history after applying history effects. */
  readonly state: EditorState
  /** Combined text changes from the previous document to this update's document. */
  readonly changes: ChangeSet
  /** Whether any transaction in this update changes the text. */
  readonly docChanged: boolean
}

/** One live working document, independent of the views displaying it. */
export interface Editor {
  readonly readOnly: ReadonlySignal<boolean>
  readonly id: symbol
  /** Undefined for a new buffer; otherwise a local path or cloud ID plus relative path. */
  readonly src: ReadonlySignal<string | undefined>
  /** Independent language/format metadata; undefined means the buffer is unclassified. */
  readonly classification: ReadonlySignal<EditorClassification | undefined>
  /** Current buffer text, independent of mounted panes and execution results. */
  readonly contents: ReadonlySignal<string>
  /** Canonical document and history. Its selection is history bookkeeping; live Code selections belong to view instances. */
  readonly state: EditorState
  readonly signal: AbortSignal
  dispatch: (...specs: TransactionSpec[]) => void
  subscribe: (listener: (update: EditorUpdate) => void) => () => void
  /** Replay this document only. User commands may coordinate several documents. */
  undo: () => boolean
  redo: () => boolean
}

/** One presentation of a backing editor, with an independent mode and Code surface. */
export interface EditorViewInstance {
  readonly id: symbol
  readonly editor: Editor
  /** The mounted host of any mode; undefined while the view is detached. */
  readonly element: ReadonlySignal<HTMLElement | undefined>
  readonly codeView: ReadonlySignal<EditorView | undefined>
}

/** Language identity is distinct from a filename extension; not every language has a media type. */
export interface EditorClassification {
  readonly languageId: string
  readonly mediaType?: string
}

/** Independent language descriptors classify source snapshots, before any editing behavior is installed. */
export interface EditorLanguage {
  id: string
  mediaType?: string
  matches: '*' | `.${string}` | ((source: EditorSourceContext) => boolean)
  /** Higher priorities win; ties retain registration order. */
  priority?: number
}

/** Context resources belong to a mode instance, independently of its React mount. */
export interface EditorResourceHost {
  editor: Editor
  /**
   * Runs once in reverse registration order when this resource owner closes or initialization fails.
   * Synchronous setup and cleanup cannot change editor/view ownership, sources, or mode choices.
   * Cleanup owns resources, not other buffers; one failure does not skip later callbacks.
   * Register synchronous ownership here, including cleanup for asynchronous work.
   */
  onDispose: (dispose: () => void) => void
}
/** Mode contexts are owned by this presentation rather than every view of the document. */
export interface EditorViewHost extends EditorResourceHost {
  instance: EditorViewInstance
}
/** Only Code-surface contributions receive a native CodeMirror view. */
export interface CodeEditorHost extends EditorViewHost {
  view: EditorView
}
/** Props the pane supplies; contributed context is bound separately. */
export interface EditorSurfaceProps {
  editor: Editor
  instance: EditorViewInstance
  active: boolean
  /** Shared by successive documents occupying one surface. Omit for independent surfaces. */
  presentationLifetime?: AbortSignal
}
export interface EditorViewProps<C> extends EditorSurfaceProps {
  context: C
}
export interface EditorViewMetadata {
  id: string
  label: string
  matches: EditorMatcher
  /** Optional filename hint when this mode saves an unnamed buffer; explicit extensions always win. */
  defaultExtension?: `.${string}`
  /** Higher priorities are preferred by default; ties retain registration order. */
  priority?: number
}
/** A mode binds its typed context once; the registry stores its uniform rendering interface. */
export interface EditorViewContribution extends EditorViewMetadata {
  bind: (host: EditorViewHost) => ComponentType<EditorSurfaceProps> | Error
}

/** Binding is deferred during CodeMirror updates; failed providers carry no renderable component. */
export type EditorViewBinding =
  | {
      type: 'unbound'
    }
  | {
      type: 'ready'
      Component: ComponentType<EditorSurfaceProps>
    }
  | {
      type: 'error'
      error: Error
    }

/** An explicit choice wins while it matches; otherwise the highest-priority view is used. */
export interface EditorViewState {
  available: readonly EditorViewContribution[]
  selected: EditorViewContribution | undefined
  binding: EditorViewBinding
}

/** Document behavior is acquired once per matching editor and released on withdrawal or close. */
export interface EditorCapability {
  id: string
  matches: EditorMatcher
  /** Return an Error when setup fails; the host releases registered resources and reports it. */
  setup: (host: EditorResourceHost) => Error | undefined
}

/** Native CodeMirror behavior is installed separately in every matching Code surface. */
export interface CodeEditorExtension {
  /** Attached extensions leave with the pane. Other extensions stay with its retained CodeMirror state. */
  lifetime?: 'surface' | 'attached'
  id: string
  matches: EditorMatcher
  extensions:
    | Extension
    | ((host: CodeEditorHost) => Extension | ReadonlySignal<Extension> | Error)
}

/** A backing or extension can prohibit document edits across every presentation. */
export interface EditorReadOnlyPolicy {
  id: string
  matches: EditorMatcher
  readOnly: ReadonlySignal<boolean>
}

/** Decorations for one tab; document-wide indicators can use just `editor`. */
export interface EditorTabIndicator {
  id: string
  order?: number
  component: ComponentType<{
    editor: Editor
    instance: EditorViewInstance
  }>
}

/** One project-relative path prompt shared by every view of a buffer. */
export interface EditorPathRequest {
  readonly viewId?: symbol
  readonly initialPath: string
  readonly pending: boolean
  readonly error?: string
}

/** Optional naming behavior supplied by a persistence extension. */
export interface EditorNaming {
  focus: (editor: Editor, viewId?: symbol) => void
  state: (editor: Editor) => ReadonlySignal<EditorPathRequest | undefined>
  rename: (editor: Editor, viewId?: symbol) => Error | undefined
  submit: (editor: Editor, path: string) => Promise<void>
  cancel: (editor: Editor) => void
}

/** Owns open editors independently of executors and mounted editor panes. */
export interface EditorsService {
  editors: ReadonlySignal<readonly Editor[]>
  /** The opening captured at creation, independent of project selection. */
  openingFor: (editor: Editor) => OpenProjectSession | undefined
  views: ReadonlySignal<readonly EditorViewInstance[]>
  /** Live views owned by this opening. Defaults to the current project opening. */
  viewsForProject: (
    opening?: OpenProjectSession
  ) => readonly EditorViewInstance[]
  /** A request to select a particular presentation in the pane showing it. */
  viewToReveal: ReadonlySignal<{ id: symbol; modeId?: string } | undefined>
  revealView: (id: symbol, modeId?: string) => void
  consumeModeReveal?: (request: { id: symbol; modeId?: string }) => boolean
  createView: (editor: Editor, modeId?: string) => EditorViewInstance | Error
  closeView: (id: symbol) => Error | undefined
  /** Create an unsaved buffer, without reading or creating a file. */
  createEditor: (contents?: string) => Editor | Error
  /** Synchronously create an independent document from contents already loaded by the caller. */
  openEditor: (src: string | undefined, contents: string) => Editor | Error
  /** Update an editor's source after a rename or reassociation; performs no file IO. */
  setSource: (id: symbol, src: string) => Error | undefined
  /** Explicitly choose a registered language, or clear the choice to resume source classification. */
  setLanguage: (id: symbol, languageId: string | undefined) => Error | undefined
  /** Observe the modes and choice of one presentation, independently of React mounts. */
  viewState: (instance: EditorViewInstance) => ReadonlySignal<EditorViewState>
  /** Docked hosts reveal modes in separate panes within a single view. */
  docked?: ReadonlySignal<boolean>
  attachDockedHost?: () => () => void
  /** Retain another surface of this presentation for a simultaneously visible pane. */
  bindMode?: (instance: EditorViewInstance, modeId: string) => void
  observeBinding?: (
    instance: EditorViewInstance,
    modeId: string
  ) => ReadonlySignal<EditorViewBinding | undefined>
  /** Choose a matching surface without replacing the buffer or its capabilities. */
  setView: (id: symbol, viewId: string) => Error | undefined
  closeEditor: (id: symbol) => Error | undefined
}
export const editorsContract = contract({
  editorNamingService: service<EditorNaming>('editors.naming'),
  editorReadOnlyPoliciesFacet: new Facet<
    EditorReadOnlyPolicy,
    readonly EditorReadOnlyPolicy[]
  >('editors.readOnlyPolicies', (values) => values),
  editorLanguagesFacet: new Facet<EditorLanguage, readonly EditorLanguage[]>(
    'editors.languages',
    (inputs) => inputs
  ),
  editorViewsFacet: new Facet<
    EditorViewContribution,
    readonly EditorViewContribution[]
  >('editors.views', (inputs) => inputs),
  editorTabIndicatorsFacet: new Facet<
    EditorTabIndicator,
    readonly EditorTabIndicator[]
  >('editors.tabIndicators', (inputs) => inputs),
  editorsService: service<EditorsService>('editors.service'),
  codeEditorsExtensionFacet: new Facet<
    CodeEditorExtension,
    readonly CodeEditorExtension[]
  >('editors.codeExtensions', (inputs) => inputs),
  editorCapabilityFacet: new Facet<
    EditorCapability,
    readonly EditorCapability[]
  >('editors.capabilities', (inputs) => inputs),
})
export const {
  editorNamingService,
  editorsService,
  editorLanguagesFacet,
  editorReadOnlyPoliciesFacet,
  editorCapabilityFacet,
  editorTabIndicatorsFacet,
  editorViewsFacet,
  codeEditorsExtensionFacet,
} = editorsContract

export const observations = inputs({
  editorsService: observeService(editorsService),
  editorReadOnlyPoliciesFacet: observe(editorReadOnlyPoliciesFacet),
  editorCapabilityFacet: observe(editorCapabilityFacet),
  editorViewsFacet: observe(editorViewsFacet),
  codeEditorsExtensionFacet: observe(codeEditorsExtensionFacet),
  editorLanguagesFacet: observe(editorLanguagesFacet),
})
