/** Provider ID and capability name, e.g. fasteners/catalog. Omit version suffixes. */
export type CapabilityId = `${string}/${string}`

/** Public authoring contracts contain guest values, never live ZDS services or React components. */
/**
 * Write metadata as literal fields so ZDS can show the permission request
 * before running any module code. A plugin ID identifies updates. It cannot
 * establish who wrote the plugin or which permissions the user approved.
 */
export interface PluginMetadata {
  id: string
  name: string
  description?: string
  /** Optional release label, e.g. "1.3.0". Independent of the host API. */
  version?: string
  /** Bundle private code into this file. Runtime dependencies are unsupported. */
  dependencies?: never
  /** Declare capabilities under this plugin's ID. No data or permission transfer. */
  provides?: readonly CapabilityId[]
  /** These named capabilities must be available before activation. */
  requires?: readonly CapabilityId[]
  /** Selects the host API independently of your plugin's release version. */
  apiVersion: 1
  /** List the operations you need. The user must approve them separately. */
  permissions: readonly string[]
}

/** Desktop editor previews declare both local modules without executing the entry. */
export type Plugin = { metadata: PluginMetadata } & (
  | { activate: Activate; editor?: never }
  | { editor: { controller: string; view: string }; activate?: never }
)

/** Supply a local ID and a synchronous function. ZDS adds the installation ID to avoid collisions. */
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

export interface EditorViewContribution {
  id: string
  title: string
  matches: `.${string}`
  /** Optional executor contributed by the same plugin, run on the same snapshot. */
  executor?: string
  /** Requires document.runAutomatically. Runs while this view is active. */
  runAutomatically?: boolean
  render: (input: DocumentViewInput) => DocumentViewContent
  /** Requires document.write and an explicit Apply action in the view. */
  edit?: { title: string; run: (input: DocumentViewInput) => DocumentPatch }
}

/** Each API v1 shorthand is pinned to one contract major. Never follow the latest adapter. */
export interface ContributionVersions {
  command: 1
  settings: 1
  executor: 1
  editorView: 1
}

export interface Contributions {
  command: CommandContribution
  settings: SettingsContribution
  /** Requires document.read and an authorized run against a specific document. */
  executor: ExecutorContribution
  /** Requires document.read. All UI is rendered by the host. */
  editorView: EditorViewContribution
}

/** Register commands during activation. Wait until a command runs to show notifications. */
export interface PluginAPI {
  /** Register during activation or call from an installed command. */
  services: <Contracts>() => {
    provide<K extends keyof Contracts & CapabilityId>(
      id: K,
      methods: Contracts[K]
    ): void
    call<
      K extends keyof Contracts & CapabilityId,
      M extends keyof Contracts[K] & string,
    >(
      id: K,
      method: M,
      input: Contracts[K][M] extends (input: infer I) => unknown ? I : never
    ): Contracts[K][M] extends (...args: never[]) => infer R ? R : never
  }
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
