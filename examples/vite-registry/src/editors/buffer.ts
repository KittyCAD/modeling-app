import { computed, effect, signal, untracked } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import type { Transaction, TransactionSpec } from '@codemirror/state'
import type { FileResource } from '../file-system/contract.ts'
import { matchesEditor } from './contract.ts'
import type { Editor, EditorCapability, EditorLanguage, EditorSource } from './contract.ts'

export function createEditorBuffer(
  file: FileResource, initial: string,
  languages: ReadonlySignal<readonly EditorLanguage[]>,
  capabilities: ReadonlySignal<readonly EditorCapability[]>,
  report: (error: unknown) => void,
) {
  const lifetime = new AbortController()
  let state = EditorState.create({ doc: initial, extensions: history() })
  const contents = signal(state.doc.toString())
  const saved = signal(contents.peek())
  const saving = signal(false)
  const dirty = computed(() => contents.value !== saved.value)
  const lineEnd = initial.includes('\r\n') && !/(^|[^\r])\n/.test(initial) ? '\r\n' : '\n'
  let diskContents = initial

  function documentText() {
    return contents.peek().replaceAll('\n', lineEnd)
  }

  const save = file.fs.replaceText && (async () => {
    if (saving.peek() || !dirty.peek()) return
    const revision = contents.peek()
    const text = documentText()
    saving.value = true
    try {
      await file.fs.replaceText!(file.path, diskContents, text, lifetime.signal)
      diskContents = text
      saved.value = revision
    } finally {
      saving.value = false
    }
  })
  const src = file.path.join('/')
  const source = computed<EditorSource>(() => ({ src, contents: contents.value, mediaType: file.mediaType }))
  const languageId = computed(() => languages.value.find(({ matches }) => matchesEditor(matches, source.value))?.id)
  const classification = computed(() => ({ ...source.value, languageId: languageId.value }))
  const subscribers = new Set<(transaction: Transaction) => void>()

  function apply(transaction: Transaction) {
    state = transaction.state
    if (!transaction.docChanged) return
    for (const subscriber of subscribers) subscriber(transaction)
    contents.value = state.doc.toString()
  }

  const editor: Editor = {
    src, contents, languageId, signal: lifetime.signal,
    dispatch: (spec) => apply(state.update(spec)),
    undo: () => undo({ state, dispatch: apply }),
    redo: () => redo({ state, dispatch: apply }),
  }

  const mounted = new Map<EditorCapability, (() => void)[]>()
  function disposeCapability(capability: EditorCapability) {
    const cleanup = mounted.get(capability)
    mounted.delete(capability)
    for (const dispose of cleanup?.reverse() ?? []) {
      try { untracked(dispose) } catch (error) { report(error) }
    }
  }
  const stop = effect(() => {
    const context = classification.value
    const wanted = new Set(capabilities.value.filter(({ matches }) => {
      try { return matchesEditor(matches, context) } catch (error) { report(error); return false }
    }))
    for (const capability of mounted.keys()) if (!wanted.has(capability)) disposeCapability(capability)
    for (const capability of wanted) {
      if (mounted.has(capability)) continue
      const cleanup: (() => void)[] = []
      mounted.set(capability, cleanup)
      try {
        const error = untracked(() => capability.setup({ editor, onDispose: (dispose) => cleanup.push(dispose) }))
        if (error) throw error
      } catch (error) {
        disposeCapability(capability)
        report(error)
      }
    }
  })

  return {
    editor,
    classification,
    dirty, saving, save, documentText,
    subscribe(listener: (transaction: Transaction) => void) {
      subscribers.add(listener)
      return () => { subscribers.delete(listener) }
    },
    update(spec: TransactionSpec) { apply(state.update(spec)) },
    dispose() {
      stop()
      lifetime.abort()
      for (const capability of [...mounted.keys()].reverse()) disposeCapability(capability)
      subscribers.clear()
    },
  }
}
