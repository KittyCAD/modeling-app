import type { ProblemFixer } from '@src/lib/editorProblems/registry/contract'
import type { AreaConfig } from '@src/lib/workspaces/layout'
import type { AreaAutomation } from '@src/lib/workspaces/areaAutomation'
import type { CustomIconName } from '@src/components/CustomIcon'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
export { workspaceAreasFacet }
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
import type { ReadonlySignal, Signal } from '@preact/signals-core'
import type {
  EditorMatchContext,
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

/** The history field is opaque to the Editor. Its positions are only valid for the captured text. */
export interface EditorHistorySnapshot {
  text: string
  field: unknown
}

/** One live working document, independent of the views displaying it. */
export interface Editor {
  /** Original storage bytes for a read-only file. Its empty text document is never a save source. */
  readonly binary?: Signal<Uint8Array>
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

/** One presentation of an Editor. Its Areas share a model and have their own Code surface. */
export interface EditorAreaGroup {
  readonly id: symbol
  readonly editor: Editor
  /** The mounted primary Area host; undefined while the view is detached. */
  readonly element: ReadonlySignal<HTMLElement | undefined>
  readonly codeView: ReadonlySignal<EditorView | undefined>
}

/** Language identity is distinct from a filename extension; not every language has a media type. */
export type EditorClassification =
  | { readonly languageId: string; readonly mediaType?: string }
  | { readonly languageId?: never; readonly mediaType: string }

/** Storage format known before reading text. Unregistered extensions use the text reader. */
export interface EditorFileFormat {
  readonly extension: `.${string}`
  readonly representation: 'text' | 'binary'
  readonly mediaType: string
}

/** Independent language descriptors classify source snapshots, before any editing behavior is installed. */
export interface EditorLanguage {
  id: string
  mediaType?: string
  matches: '*' | `.${string}` | ((source: EditorSourceContext) => boolean)
  /** Higher priorities win; ties retain registration order. */
  priority?: number
}

/** Context resources belong to a bound Area, independently of its React mount. */
export interface EditorResourceHost {
  editor: Editor
  /**
   * Runs once in reverse registration order when this resource owner closes or initialization fails.
   * Synchronous setup and cleanup cannot change Editor ownership, sources, or Area choices.
   * Cleanup owns resources, not other buffers; one failure does not skip later callbacks.
   * Register synchronous ownership here, including cleanup for asynchronous work.
   */
  onDispose: (dispose: () => void) => void
}
/** Area contexts are owned by this presentation rather than every view of the document. */
export interface EditorAreaHost extends EditorResourceHost {
  /** Follows the placement while this view retains its editor and resources. */
  readonly config?: ReadonlySignal<AreaConfig>
  instance: EditorAreaGroup
}
/** Only Code-surface contributions receive a native CodeMirror view. */
export interface CodeEditorHost extends EditorAreaHost {
  view: EditorView
}
/** Props the pane supplies; contributed context is bound separately. */
export interface EditorSurfaceProps {
  editor: Editor
  instance: EditorAreaGroup
  active: boolean
  /** Shared by successive documents occupying one surface. Omit for independent surfaces. */
  presentationLifetime?: AbortSignal
  /** One visible placement per Area type supplies Workspace commands. Standalone views omit this. */
  workspaceRole?: 'primary' | 'additional'
}
export interface EditorAreaProps<C> extends EditorSurfaceProps {
  context: C
}
export interface EditorAreaMetadata {
  fixer?: ProblemFixer
  /** Rendered when no compatible project or file is bound. */
  Unbound?: ComponentType
  zookeeper?: AreaAutomation
  enabled?: () => boolean
  focusPriority?: number
  independentSurface?: boolean
  icon?: CustomIconName
  id: string
  label: string
  matches: EditorMatcher
  /** Optional filename hint when this Area saves an unnamed buffer; explicit extensions always win. */
  defaultExtension?: `.${string}`
  /** Higher priorities are preferred by default; ties retain registration order. */
  priority?: number
}
/** A file Area binds its typed context once; the registry stores its uniform rendering interface. */
export interface EditorAreaContribution extends EditorAreaMetadata {
  scope: 'file'
  /** Return a stable provider identity. A change releases the old binding even
   * when the same Area still matches, for example after a file rename. */
  bindingKey?: (input: EditorMatchContext) => unknown
  bind: (host: EditorAreaHost) => ComponentType<EditorSurfaceProps> | Error
}

/** Binding is deferred during CodeMirror updates; failed providers carry no renderable component. */
export type EditorAreaBinding =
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
export interface EditorAreaState {
  available: readonly EditorAreaContribution[]
  selected: EditorAreaContribution | undefined
  binding: EditorAreaBinding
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
  /** Opening-specific restrictions follow the document across tab selections. */
  readOnly:
    | ReadonlySignal<boolean>
    | ((opening: OpenProjectSession | undefined, src: string) => boolean)
}

/** Decorations for one tab; document-wide indicators can use just `editor`. */
export interface EditorTabIndicator {
  id: string
  order?: number
  component: ComponentType<{
    editor: Editor
    instance: EditorAreaGroup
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
  areaGroups: ReadonlySignal<readonly EditorAreaGroup[]>
  /** Facets can read the active project's views without invoking a service method. */
  currentProjectAreaGroups: ReadonlySignal<readonly EditorAreaGroup[]>
  /** Live Area groups owned by a specific project opening. */
  areaGroupsForProject: (
    opening: OpenProjectSession
  ) => readonly EditorAreaGroup[]
  /** A request to select a particular presentation in the pane showing it. */
  /** A visible duplicate can receive commands while document selection stays on the original group. */
  attachAreaTarget: (
    owner: EditorAreaGroup,
    areaId: string,
    target: EditorAreaGroup
  ) => () => void
  areaTarget: (ownerId: symbol, areaId: string) => EditorAreaGroup | undefined
  areaToReveal: ReadonlySignal<{ id: symbol; areaId?: string } | undefined>
  revealArea: (id: symbol, areaId?: string) => void
  consumeAreaReveal?: (request: { id: symbol; areaId?: string }) => boolean
  createAreaGroup: (editor: Editor, areaId?: string) => EditorAreaGroup | Error
  closeAreaGroup: (id: symbol) => Error | undefined
  /** Create an unsaved buffer, without reading or creating a file. */
  createEditor: (contents?: string) => Editor | Error
  /** Synchronously create an independent document from contents already loaded by the caller. */
  openEditor: (
    src: string | undefined,
    contents: string | { bytes: Uint8Array; approvedBytes?: number },
    opening?: OpenProjectSession,
    /** Restore CodeMirror history only when reopening the exact text of an undone deletion. */
    restoredHistory?: EditorHistorySnapshot
  ) => Editor | Error
  /** Update an editor's source after a rename or reassociation; performs no file IO. */
  setSource: (id: symbol, src: string) => Error | undefined
  /** Explicitly choose a registered language, or clear the choice to resume source classification. */
  setLanguage: (id: symbol, languageId: string | undefined) => Error | undefined
  /** Observe the compatible Areas and selection of one presentation, independently of React mounts. */
  areaState: (instance: EditorAreaGroup) => ReadonlySignal<EditorAreaState>
  /** Retain another surface of this presentation for a simultaneously visible pane. */
  bindArea?: (
    instance: EditorAreaGroup,
    areaId: string,
    config?: AreaConfig
  ) => undefined | (() => void)
  observeBinding?: (
    instance: EditorAreaGroup,
    areaId: string
  ) => ReadonlySignal<EditorAreaBinding | undefined>
  /** Choose a matching surface without replacing the buffer or its capabilities. */
  selectArea: (id: symbol, viewId: string) => Error | undefined
  closeEditor: (id: symbol) => Error | undefined
}
export const editorsContract = contract({
  editorNamingService: service<EditorNaming>('editors.naming'),
  editorReadOnlyPoliciesFacet: new Facet<
    EditorReadOnlyPolicy,
    readonly EditorReadOnlyPolicy[]
  >('editors.readOnlyPolicies', (values) => values),
  /** First matching extension in Plankton precedence order wins. */
  editorFileFormatsFacet: new Facet<
    EditorFileFormat,
    readonly EditorFileFormat[]
  >('editors.fileFormats', (inputs) => inputs),
  editorLanguagesFacet: new Facet<EditorLanguage, readonly EditorLanguage[]>(
    'editors.languages',
    (inputs) => inputs
  ),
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
  editorFileFormatsFacet,
  editorLanguagesFacet,
  editorReadOnlyPoliciesFacet,
  editorCapabilityFacet,
  editorTabIndicatorsFacet,
  codeEditorsExtensionFacet,
} = editorsContract

export const observations = inputs({
  editorsService: observeService(editorsService),
  editorReadOnlyPoliciesFacet: observe(editorReadOnlyPoliciesFacet),
  editorCapabilityFacet: observe(editorCapabilityFacet),
  workspaceAreasFacet: observe(workspaceAreasFacet),
  codeEditorsExtensionFacet: observe(codeEditorsExtensionFacet),
  editorFileFormatsFacet: observe(editorFileFormatsFacet),
  editorLanguagesFacet: observe(editorLanguagesFacet),
})
