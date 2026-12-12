import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signal } from '@preact/signals-core'
import { formatEditor } from './format.ts'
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

test('saving commits only the in-flight revision and retains edits typed while saving', async () => {
  let disk = 'first\r\n'
  let completeSave!: () => void
  const saved = new Promise<void>((resolve) => { completeSave = resolve })
  const buffer = createEditorBuffer({
    kind: 'file', id: 'script', name: 'script.kcl', path: ['script.kcl'],
    fs: {
      async list() { return [] },
      async read() { return new TextEncoder().encode(disk) },
      async replaceText(_path, expected, next) {
        assert.equal(disk, expected)
        await saved
        disk = next
      },
    },
  }, disk, signal([]), signal([]), (error) => { throw error })
  assert.equal(buffer.dirty.value, false)
  buffer.editor.dispatch({ changes: { from: 0, to: 5, insert: 'second' } })
  const saving = buffer.save!()
  buffer.editor.dispatch({ changes: { from: 0, to: 6, insert: 'third' } })

  completeSave()
  await saving
  assert.equal(disk, 'second\r\n')
  assert.equal(buffer.editor.contents.value, 'third\n')
  assert.equal(buffer.dirty.value, true)
  await buffer.save!()
  assert.equal(disk, 'third\r\n')
  assert.equal(buffer.dirty.value, false)
  buffer.dispose()
})

test('formatting is undoable and leaves edits typed while a formatter runs intact', async () => {
  const fs = { async list() { return [] }, async read() { return new Uint8Array() } }
  const buffer = createEditorBuffer({
    kind: 'file', id: 'script', name: 'script.kcl', path: ['script.kcl'], fs,
  }, 'x=1', signal([]), signal([]), (error) => { throw error })
  const editor = buffer.editor
  const formatter = { id: 'format-kcl', matches: '.kcl', async format() { return 'x = 1' } } as const

  await formatEditor(editor, formatter)
  assert.equal(editor.contents.peek(), 'x = 1')
  assert.equal(editor.undo(), true)
  assert.equal(editor.contents.peek(), 'x=1')

  const formatting = formatEditor(editor, formatter)
  editor.dispatch({ changes: { from: 3, insert: '0' } })
  await formatting
  assert.equal(editor.contents.peek(), 'x=10')
  buffer.dispose()
})
