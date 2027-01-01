import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import {
  Compartment,
  EditorState,
  Transaction,
  type Extension,
} from '@codemirror/state'
import { EditorView, tooltips } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'
import {
  signal,
  batch,
  computed,
  effect,
  untracked,
  type ReadonlySignal,
} from '@preact/signals-core'
import type {
  CodeEditorExtension,
  EditorAreaHost,
} from '@src/lib/editors/registry/contract'
import { isErr, trap } from '@src/lib/trap'
import { editorMatchContext, matchesEditor } from '@src/lib/editors/matching'

/** Each Code surface owns its DOM and selection; only text changes enter document history. */
export function createCodeSurface(
  host: EditorAreaHost,
  contributions: ReadonlySignal<readonly CodeEditorExtension[]>,
  run: <T>(callback: () => T) => T
) {
  const { editor } = host
  const mounted = signal(false)
  const compartment = new Compartment()
  const editing = new Compartment()
  let sending = false
  let updating = false
  let firstCompositionChange = false
  let closed = false
  // Completion documentation can extend past the pane's clipping boundary.
  const tooltipParent = document.createElement('div')
  tooltipParent.className = 'code-mirror-override absolute top-0'
  const view = new EditorView({
    state: EditorState.create({
      doc: editor.state.doc,
      extensions: [
        compartment.of([]),
        editing.of([]),
        EditorView.domEventObservers({
          compositionstart() {
            firstCompositionChange = true
          },
        }),
        tooltips({ parent: tooltipParent }),
      ],
    }),
    dispatchTransactions: (transactions) => {
      if (
        editor.readOnly.peek() &&
        transactions.some((transaction) => transaction.docChanged)
      )
        return
      updating = true
      try {
        batch(() => {
          for (const transaction of transactions) {
            if (!transaction.docChanged) continue
            sending = true
            try {
              // History captures the editing surface's selection, not a different pane's cursor.
              editor.dispatch({
                selection: transaction.startState.selection,
                annotations: Transaction.addToHistory.of(false),
              })
              const isolation =
                transaction.annotation(isolateHistory) ??
                (transaction.isUserEvent('rename') ? 'full' : undefined)
              // Firefox can deliver the first change after compositionend as a continuation.
              const userEvent =
                transaction.annotation(Transaction.userEvent) ?? 'input'
              const startsComposition =
                firstCompositionChange && userEvent === 'input.type.compose'
              firstCompositionChange = false
              editor.dispatch({
                changes: transaction.changes,
                selection: transaction.state.selection,
                annotations: [
                  Transaction.addToHistory.of(
                    transaction.annotation(Transaction.addToHistory) ?? true
                  ),
                  Transaction.userEvent.of(
                    startsComposition ? 'input.type.compose.start' : userEvent
                  ),
                  Transaction.time.of(
                    transaction.annotation(Transaction.time) ?? Date.now()
                  ),
                  ...(isolation ? [isolateHistory.of(isolation)] : []),
                ],
              })
            } finally {
              sending = false
            }
          }
          view.update(transactions)
        })
      } finally {
        updating = false
      }
    },
  })
  host.onDispose(() => {
    closed = true
    view.destroy()
  })
  host.onDispose(
    effect(() => {
      const readOnly = editor.readOnly.value
      queueMicrotask(() => {
        if (!closed)
          view.dispatch({
            effects: editing.reconfigure([
              EditorState.readOnly.of(readOnly),
              EditorView.editable.of(!readOnly),
            ]),
          })
      })
    })
  )
  host.onDispose(
    effect(() => {
      if (!mounted.value) return
      view.dom.ownerDocument.body.appendChild(tooltipParent)
      return () => tooltipParent.remove()
    })
  )
  view.dom.dataset.editorCode = ''
  host.onDispose(
    editor.subscribe((update) => {
      if (sending || !update.docChanged) return
      view.update([
        view.state.update({
          changes: update.changes,
          filter: false,
          annotations: Transaction.userEvent.of('sync'),
        }),
      ])
    })
  )
  const instances = new Map<
    CodeEditorExtension,
    { extension: Extension; resources: ReturnType<typeof createEditorCleanup> }
  >()
  const failed = new Set<CodeEditorExtension>()
  host.onDispose(() => {
    failed.clear()
    for (const instance of instances.values()) instance.resources.dispose()
    instances.clear()
  })
  const matching = computed(() =>
    contributions.value.filter(
      (contribution) =>
        (contribution.lifetime !== 'attached' || mounted.value) &&
        matchesEditor(contribution.matches, editorMatchContext(editor))
    )
  )
  let current: readonly Extension[] = []
  const apply = () => {
    if (closed) return
    const definitions = matching.peek()
    for (const [definition, instance] of instances) {
      if (!definitions.includes(definition)) {
        instances.delete(definition)
        instance.resources.dispose()
      }
    }
    for (const definition of failed) {
      if (!definitions.includes(definition)) failed.delete(definition)
    }
    const next = definitions.flatMap<Extension>((definition) => {
      if (failed.has(definition)) return []
      const existing = instances.get(definition)
      if (existing) return [existing.extension]
      const resources = createEditorCleanup()
      let extension: Extension | ReadonlySignal<Extension> | Error
      try {
        const provided = definition.extensions
        extension =
          typeof provided === 'function'
            ? run(() =>
                provided({
                  ...host,
                  view,
                  onDispose: (callback) =>
                    resources.onDispose(() => run(callback)),
                })
              )
            : provided
      } catch (cause) {
        extension = isErr(cause) ? cause : new Error(String(cause))
      }
      if (isErr(extension)) {
        resources.dispose()
        // A failed factory can retry after withdrawal or losing its match, not on every edit.
        failed.add(definition)
        trap(extension)
        return []
      }
      if ('peek' in extension) {
        const instance = { extension: extension.peek(), resources }
        instances.set(definition, instance)
        resources.onDispose(
          extension.subscribe((next) => {
            if (instance.extension === next) return
            instance.extension = next
            schedule()
          })
        )
        return [instance.extension]
      }
      instances.set(definition, { extension, resources })
      return [extension]
    })
    if (
      next.length === current.length &&
      next.every((extension, index) => extension === current[index])
    )
      return
    view.dispatch({ effects: compartment.reconfigure(next) })
    current = next
  }
  let queued = false
  function schedule() {
    if (!updating) {
      untracked(apply)
      return
    }
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      apply()
    })
  }
  host.onDispose(matching.subscribe(schedule))
  return { view, mounted }
}
