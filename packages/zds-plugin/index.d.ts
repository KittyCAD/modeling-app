/** Public authoring contracts contain guest values, never live ZDS services or React components. */
export interface PluginMetadata {
  id: string
  name: string
  description?: string
  apiVersion: 1
  permissions: readonly string[]
}

export interface Plugin {
  metadata: PluginMetadata
  activate: Activate
}

export interface CommandContribution {
  id: string
  title: string
  run: () => void
}

export type SettingValue = string | boolean | number

/** User-scoped, host-rendered fields. Definitions describe data, never executable UI. */
export type SettingDefinition = {
  title: string
  description?: string
} & (
  | { type: 'string'; default: string; maxLength?: number }
  | { type: 'boolean'; default: boolean }
  | { type: 'number'; default: number; min?: number; max?: number }
)

export interface SettingsContribution {
  fields: Readonly<Record<string, SettingDefinition>>
}

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/** A snapshot of the document authorized by the user's action in the current view. */
export interface DocumentSnapshot {
  readonly text: string
  readonly revision: string
}

export interface ExecutorContribution {
  id: string
  matches: `.${string}`
  run: (document: DocumentSnapshot) => JsonValue
}

export interface DocumentViewInput {
  readonly document: DocumentSnapshot
  readonly result: JsonValue
  /** Zero-based index of the currently displayed page. */
  readonly page: number
}

export interface DocumentViewContent {
  pages: readonly {
    blocks: readonly (
      | { kind: 'heading' | 'text' | 'code'; text: string }
      // Ordered, nonoverlapping UTF-16 ranges in the authorized snapshot.
      | { kind: 'markdown'; from: number; to: number }
    )[]
  }[]
}

export interface DocumentPatch {
  revision: string
  /** Ordered, nonoverlapping UTF-16 ranges in DocumentSnapshot.text. */
  changes: readonly { from: number; to: number; insert: string }[]
}

export interface CustomViewState {
  page: number
  pageCount: number
  presenting: boolean
  running: boolean
  canEdit: boolean
}

/** A component tree emitted by the plugin sandbox and drawn by ZDS. */
export type CustomViewNode =
  | {
      kind: 'group'
      className?: string
      layout?:
        | 'column'
        | 'row'
        | 'canvas'
        | 'stage'
        | 'toolbar'
        | 'overlay'
        | 'overlay-top'
      children: readonly CustomViewNode[]
    }
  | { kind: 'page' }
  | { kind: 'text'; text: string; status?: boolean; visuallyHidden?: boolean }
  | {
      kind: 'button'
      text: string
      action: string
      disabled?: boolean
      icon?: 'previous' | 'next' | 'close'
    }
  | { kind: 'progress'; label: string; value: number; max: number }

export type CustomViewAction =
  | { type: 'page'; page: number }
  | { type: 'present' | 'exit' | 'edit' | 'run' }
  | null

export interface CustomDocumentView {
  /** Load the open document's sibling stylesheet into the view. */
  documentTheme?: boolean
  render: (state: CustomViewState) => CustomViewNode
  /** Navigation keys send next, previous, first, or last to this handler. */
  onAction: (input: CustomViewState & { action: string }) => CustomViewAction
}

export interface EditorViewContribution {
  id: string
  title: string
  matches: `.${string}`
  /** Optional executor contributed by the same plugin, run on the same snapshot. */
  executor?: string
  /** Requires document.runAutomatically. Runs while this view is active. */
  runAutomatically?: boolean
  /** Use the host slide canvas, sibling stylesheet, and fullscreen controls. */
  presentation?: 'slides'
  /** Supply a custom component tree and action handler from the plugin sandbox. */
  customView?: CustomDocumentView
  /** Allow direct user editing of rendered Markdown ranges. Requires document.write. */
  inlineEditing?: boolean
  render: (input: DocumentViewInput) => DocumentViewContent
  /** Requires document.write and an explicit Apply action in the view. */
  edit?: { title: string; run: (input: DocumentViewInput) => DocumentPatch }
}

/** Each supported contribution point has a host adapter. Future SDK entry points extend this map. */
export interface Contributions {
  command: CommandContribution
  settings: SettingsContribution
  /** Requires document.read and an authorized run against a specific document. */
  executor: ExecutorContribution
  /** Requires document.read. All UI is rendered by the host. */
  editorView: EditorViewContribution
}

/** API version 1. Register during activation; command handlers run only on host invocation. */
export interface PluginAPI {
  contribute: <K extends keyof Contributions>(
    kind: K,
    value: Contributions[K]
  ) => void
  ui: {
    /** Requires the declared and granted `ui.notify` permission. */
    notify: (message: string) => void
  }
  /** Read current values of this installation's declared settings. No additional permission is needed. */
  settings: {
    getString: (key: string) => string
    getBoolean: (key: string) => boolean
    getNumber: (key: string) => number
  }
}

export type Activate = (zds: PluginAPI) => void
