import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signal } from '@preact/signals-core'
import { createEditorBuffer } from './buffer.ts'
import type { EditorCapability, EditorLanguage } from './contract.ts'

test('editor capabilities follow document classification and release resources on withdrawal', () => {
  const capabilities = signal<EditorCapability[]>([])
  const languages = signal<EditorLanguage[]>([{ id: 'KCL', matches: '.kcl' }])
  const events: string[] = []
  const backing = { async list() { return [] }, async read() { return new Uint8Array() } }
  const buffer = createEditorBuffer({
    kind: 'file', id: 'MAIN.KCL', name: 'MAIN.KCL', path: ['MAIN.KCL'], fs: backing,
  }, 'old', languages, capabilities, (error) => { throw error })
  const changes: string[] = []
  buffer.subscribe((transaction) => changes.push(transaction.newDoc.toString()))
  capabilities.value = [{
    id: 'observe', matches: (source) => source.languageId === 'KCL',
    setup({ onDispose }) { events.push('installed'); onDispose(() => events.push('released')) },
  }]
  buffer.editor.dispatch({ changes: { from: 0, to: 3, insert: 'new' } })
  assert.equal(buffer.editor.contents.value, 'new')
  assert.equal(buffer.editor.undo(), true)
  assert.equal(buffer.editor.redo(), true)
  assert.deepEqual(changes, ['new', 'old', 'new'])
  languages.value = []
  assert.deepEqual(events, ['installed', 'released'])
  buffer.dispose()
  assert.equal(buffer.editor.signal.aborted, true)
})
