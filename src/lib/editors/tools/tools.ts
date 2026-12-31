import { Effect } from 'effect'
import {
  asError,
  runOperation,
  type Operation,
  type PreparedOperation,
} from '@src/lib/commands/operation'
import { rewriteAction } from '@src/lib/editors/tools/codeAction'
import type { EditorSelection } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { documentChanges } from '@src/lib/editors/changes'
import type { Editor } from '@src/lib/editors/registry/contract'

/**
 * Two Areas can share an Editor. Capture the originating Area and document
 * revision before collecting input so a later focus change cannot redirect
 * the edit. Long-running work can use signal to stop when the preview expires.
 */
export interface ToolSnapshot {
  readonly areaId: symbol
  readonly editorId: symbol
  readonly source: string
  readonly src?: string
  readonly version: number
  readonly signal: AbortSignal
}

/**
 * A tool collects arguments in one kind of Area. Its refactoring ID names
 * the planner that will turn those arguments into a proposed document.
 */
export interface EditorTool {
  id: string
  title: string
  area: string
  needsExecution?: boolean
  /** Submitted arguments can own the picks after a dialog releases its selection. */
  selectionSource?: 'area' | 'input'
  refactoring: string
  collect: (snapshot: ToolSnapshot, input: unknown) => unknown
}

/**
 * Plan from the captured source. Return the full proposed text and, if
 * needed, a selection in that new text. The Area applies the edit later.
 */
export interface Refactoring {
  id: string
  plan: (
    snapshot: ToolSnapshot,
    args: unknown
  ) => Promise<string | { source: string; selection?: EditorSelection } | Error>
}

export interface ToolCatalog {
  tools: ReadonlySignal<readonly EditorTool[]>
  refactorings: ReadonlySignal<readonly Refactoring[]>
}

/**
 * Show before and after for review. Run apply to accept this exact edit,
 * or call cancel to release the preview when the user dismisses it.
 */
export interface ToolPreview extends ReturnType<typeof rewriteAction> {
  version: number
  src?: string
  before: string
  after: string
  apply: PreparedOperation<undefined>
  cancel: () => void
}

export interface ToolReceipt {
  src?: string
  version: number
  before: string
  after: string
  changed: boolean
}

export type AreaTools = ReturnType<typeof createAreaTools>

/**
 * Each Area owns one pending preview. Starting another tool in this Area
 * replaces it. An edit to the shared document expires previews in every
 * Area showing that document.
 */
export function createAreaTools(
  catalog: ToolCatalog,
  {
    area,
    areaId,
    editor,
    selection,
    execution,
    reveal,
    afterEdit,
    previewOnly,
  }: {
    area: string
    areaId: symbol
    editor: Editor
    selection: ReadonlySignal<unknown>
    execution?: ReadonlySignal<object | null | undefined>
    reveal?: (selection: EditorSelection) => void
    previewOnly?: ReadonlySignal<boolean>
    afterEdit?: () => Promise<void>
  }
) {
  const available = computed(() =>
    catalog.tools.value.filter((tool) => tool.area === area)
  )
  // Each Area numbers its own revisions, so it also needs its own document URI.
  // Undo restores text but advances the revision like any other edit.
  const uri = 'zds-tool:/' + crypto.randomUUID()
  let version = 0
  let closed = false
  let cancel: (() => void) | undefined
  const unsubscribe = editor.subscribe((update) => {
    if (update.docChanged) {
      version++
      cancel?.()
    }
  })
  function dispose() {
    closed = true
    cancel?.()
    unsubscribe()
    editor.signal.removeEventListener('abort', dispose)
  }
  editor.signal.addEventListener('abort', dispose, { once: true })

  async function preview(
    id: string,
    input?: unknown,
    signal?: AbortSignal
  ): Promise<ToolPreview | Error> {
    const stale = new Error(
      'The tool was cancelled or its target changed. Try again.'
    )
    if (signal?.aborted) return stale
    const matches = available.peek().filter((tool) => tool.id === id)
    if (matches.length !== 1) return new Error('Tool unavailable or ambiguous.')
    const tool = matches[0]
    const providers = catalog.refactorings
      .peek()
      .filter((item) => item.id === tool.refactoring)
    if (providers.length !== 1)
      return new Error('Refactoring unavailable or ambiguous.')
    const provider = providers[0]
    if (
      closed ||
      editor.signal.aborted ||
      editor.readOnly.peek() ||
      previewOnly?.peek()
    )
      return new Error('The editor is closed or read-only.')
    const model = tool.needsExecution ? execution?.peek() : undefined
    if (tool.needsExecution && !model)
      return new Error('Wait for the model to finish running.')
    cancel?.()
    const controller = new AbortController()
    signal?.addEventListener('abort', finish, {
      once: true,
      signal: controller.signal,
    })
    const snapshot: ToolSnapshot = Object.freeze({
      areaId,
      editorId: editor.id,
      version,
      source: editor.contents.peek(),
      src: editor.src.peek(),
      signal: controller.signal,
    })
    const picked = selection.peek()
    // A replacement provider can reuse an ID. Check identity as well as
    // uniqueness so the user never applies a plan from a retired provider.
    const current = () =>
      !closed &&
      !editor.signal.aborted &&
      !controller.signal.aborted &&
      version === snapshot.version &&
      !editor.readOnly.value &&
      !previewOnly?.value &&
      editor.src.value === snapshot.src &&
      editor.contents.value === snapshot.source &&
      (tool.selectionSource === 'input' || selection.value === picked) &&
      (!tool.needsExecution || execution?.value === model) &&
      available.value.filter((item) => item.id === id).length === 1 &&
      available.value.includes(tool) &&
      catalog.refactorings.value.filter((item) => item.id === tool.refactoring)
        .length === 1 &&
      catalog.refactorings.value.includes(provider)
    let stop: (() => void) | undefined
    function finish() {
      if (cancel === finish) cancel = undefined
      stop?.()
      controller.abort()
    }
    cancel = finish
    stop = effect(() => {
      if (!current()) finish()
    })
    async function plan() {
      const args = await tool.collect(snapshot, input)
      if (!current()) return stale
      if (args instanceof Error) return args
      return provider.plan(snapshot, args)
    }
    try {
      const cancelled = new Promise<Error>((resolve) => {
        controller.signal.addEventListener('abort', () => resolve(stale), {
          once: true,
        })
      })
      // A planner may keep working after cancellation. Release the caller
      // immediately and ignore any result that arrives later.
      const edit = await Promise.race([cancelled, plan()])
      if (!current() || edit instanceof Error) {
        finish()
        return edit instanceof Error ? edit : stale
      }
      const after = typeof edit === 'string' ? edit : edit.source
      const doc = editor.state.doc
      const changes = documentChanges(doc, after)
      return {
        ...rewriteAction(
          tool.title,
          { uri, version: snapshot.version },
          doc,
          changes
        ),
        version: snapshot.version,
        src: snapshot.src,
        before: snapshot.source,
        after,
        cancel: finish,
        apply: Effect.tryPromise({
          try: async () => {
            if (!current()) return Promise.reject(stale)
            // Stop watching before dispatch so this edit cannot cancel itself.
            // Abort after dispatch because an abort listener can edit the
            // document synchronously and shift the ranges we just checked.
            stop?.()
            cancel = undefined
            try {
              if (!changes.empty)
                editor.dispatch({
                  changes,
                  annotations: isolateHistory.of('full'),
                })
            } finally {
              controller.abort()
            }
            if (!closed && !changes.empty) {
              if (
                typeof edit !== 'string' &&
                edit.selection &&
                editor.contents.peek() === after
              )
                reveal?.(edit.selection)
              await afterEdit?.()
            }
            return undefined
          },
          catch: asError,
        }),
      }
    } catch (cause) {
      finish()
      return asError(cause)
    }
  }

  /** Let a command keep the prepared edit across review without planning it again. */
  function operation(id: string): Operation<unknown, undefined> {
    return {
      prepare: (input) =>
        Effect.tryPromise({
          try: async (signal) => {
            const proposal = await preview(id, input, signal)
            if (proposal instanceof Error) return Promise.reject(proposal)
            return proposal.apply
          },
          catch: asError,
        }),
    }
  }
  return {
    operation,
    areaId,
    available,
    preview,
    dispose,
    cancel: () => cancel?.(),
    async runWithReceipt(
      id: string,
      input?: unknown,
      signal?: AbortSignal
    ): Promise<ToolReceipt | Error> {
      const proposal = await preview(id, input, signal)
      if (proposal instanceof Error) return proposal
      const result = await runOperation(proposal.apply)
      if (result instanceof Error) return result
      if (
        editor.src.peek() !== proposal.src ||
        editor.contents.peek() !== proposal.after
      )
        return new Error('The editor changed after the tool was applied.')
      return {
        src: proposal.src,
        version: proposal.version,
        before: proposal.before,
        after: proposal.after,
        changed: proposal.before !== proposal.after,
      }
    },
    run(id: string, input?: unknown) {
      return runOperation(Effect.flatten(operation(id).prepare(input)))
    },
  }
}
