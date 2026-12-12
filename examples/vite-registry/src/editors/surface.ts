import { effect } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import { Compartment, EditorState, Prec, Transaction } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import type { createEditorBuffer } from './buffer.ts'
import { matchesEditor } from './contract.ts'
import type { CodeEditorExtension } from './contract.ts'

export function mountCodeSurface(
  parent: HTMLElement, status: HTMLElement, buffer: ReturnType<typeof createEditorBuffer>,
  extensions: ReadonlySignal<readonly CodeEditorExtension[]>, report: (error: unknown) => void,
  save: () => void,
  format: () => boolean,
) {
  const compartment = new Compartment()
  let localUpdate = false
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: buffer.editor.contents.peek(),
      extensions: [
        basicSetup,
        compartment.of([]),
        Prec.highest(keymap.of([
          { key: 'Alt-Shift-f', run: format },
          { key: 'Mod-s', run: () => { save(); return true } },
          { key: 'Mod-z', run: buffer.editor.undo },
          { key: 'Mod-Shift-z', run: buffer.editor.redo },
          { key: 'Mod-y', run: buffer.editor.redo },
        ])),
        EditorView.contentAttributes.of({ 'aria-label': `Code for ${buffer.editor.src}` }),
        EditorView.theme({
          '&': { height: '100%' },
          '.cm-scroller': { overflow: 'auto' },
          '.cm-content': { fontFamily: 'var(--font-mono, monospace)' },
          '.cm-gutters': { backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--muted-foreground)' },
        }),
      ],
    }),
    dispatchTransactions(transactions, target) {
      target.update(transactions)
      localUpdate = true
      try {
        for (const transaction of transactions) {
          if (!transaction.docChanged) continue
          const userEvent = transaction.annotation(Transaction.userEvent)
          buffer.update({
            changes: transaction.changes,
            annotations: userEvent ? Transaction.userEvent.of(userEvent) : undefined,
          })
        }
      } finally {
        localUpdate = false
      }
    },
  })
  const unsubscribe = buffer.subscribe((transaction) => {
    if (!localUpdate) view.dispatch({ changes: transaction.changes, annotations: Transaction.addToHistory.of(false) })
  })
  let configured: readonly CodeEditorExtension[] = []
  let closed = false
  const stopExtensions = effect(() => {
    const source = buffer.classification.value
    const next = extensions.value.filter(({ matches }) => {
      try { return matchesEditor(matches, source) } catch (error) { report(error); return false }
    })
    if (next.length === configured.length && next.every((item, index) => item === configured[index])) return
    configured = next
    queueMicrotask(() => {
      if (closed || next !== configured) return
      void Promise.all(next.map(async ({ extensions }) => {
        try { return typeof extensions === 'function' ? await extensions({ editor: buffer.editor, view }) : extensions }
        catch (error) {
          if (!closed && next === configured) report(error)
          return []
        }
      })).then((values) => {
        if (!closed && next === configured) view.dispatch({ effects: compartment.reconfigure(values) })
      }).catch(report)
    })
  })
  const stopStatus = effect(() => {
    status.textContent = buffer.saving.value ? 'Saving…' : buffer.dirty.value ? 'Unsaved changes'
      : buffer.editor.languageId.value ?? 'Plain text'
  })
  function close() {
    if (closed) return
    closed = true
    unsubscribe()
    stopExtensions()
    stopStatus()
    buffer.editor.signal.removeEventListener('abort', close)
    view.destroy()
  }
  buffer.editor.signal.addEventListener('abort', close, { once: true })
  return close
}
