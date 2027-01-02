import { isolateHistory, undoDepth } from '@codemirror/commands'
import { signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import { createProjectHistory } from '@src/lib/projectSession/next/history'
import { expect, it } from 'vitest'

function addEditor(history: ReturnType<typeof createProjectHistory>) {
  const { document } = createEditorDocument('', () => true, {
    canReplay: (direction) => history.canReplay(direction, document),
    isolate: () => history.shouldIsolate(document),
    record: (discarded) => history.record(document, discarded),
    replayed: (direction) => history.replayed(direction, document),
  })
  return document
}

it('keeps cross-file undo order and drops expired steps when CodeMirror trims history', async () => {
  const history = createProjectHistory(new AbortController().signal)
  const first = addEditor(history)
  const second = addEditor(history)
  const edit = () =>
    first.dispatch({
      changes: { from: 0, insert: 'a' },
      annotations: isolateHistory.of('full'),
    })

  second.dispatch({ changes: { from: 0, insert: 'x' } })
  for (let i = 0; i < 120; i++) edit()
  second.dispatch({ changes: { from: 1, insert: 'y' } })
  edit()
  const retained = undoDepth(first.state)
  expect(retained).toBeLessThan(120)

  await history.run('undo')
  expect(first.contents.peek()).toBe('a'.repeat(120))
  await history.run('undo')
  expect(second.contents.peek()).toBe('x')
  for (let i = 1; i < retained; i++) await history.run('undo')
  await history.run('undo')
  expect(second.contents.peek()).toBe('')
  expect(history.canUndo.peek()).toBe(false)
})

it('undoes edits and a file operation in the order they happened across editors', async () => {
  const opening = new AbortController()
  const history = createProjectHistory(opening.signal)
  const first = addEditor(history)
  const second = addEditor(history)
  let hasFile = true
  first.dispatch({ changes: { from: 0, insert: 'a' }, userEvent: 'input.type' })
  first.dispatch({ changes: { from: 1, insert: 'b' }, userEvent: 'input.type' })
  hasFile = false
  history.record({
    undo: async () => {
      hasFile = true
      return true
    },
    redo: async () => {
      hasFile = false
      return true
    },
  })
  second.dispatch({
    changes: { from: 0, insert: 'x' },
    userEvent: 'input.type',
  })
  first.dispatch({ changes: { from: 2, insert: 'c' }, userEvent: 'input.type' })

  await history.run('undo')
  expect(first.contents.peek()).toBe('ab')
  await history.run('undo')
  expect(second.contents.peek()).toBe('')
  await history.run('undo')
  expect(hasFile).toBe(true)
  await history.run('undo')
  expect(first.contents.peek()).toBe('')
  expect(history.canUndo.peek()).toBe(false)

  await history.run('redo')
  expect(first.contents.peek()).toBe('ab')
  await history.run('redo')
  expect(hasFile).toBe(false)
  await history.run('redo')
  expect(second.contents.peek()).toBe('x')
  await history.run('redo')
  expect(first.contents.peek()).toBe('abc')
  expect(history.canRedo.peek()).toBe(false)
})

it('keeps a failed file action available for retry and drops history when the project closes', async () => {
  const opening = new AbortController()
  const history = createProjectHistory(opening.signal)
  let blocked = true
  history.record({
    undo: async () =>
      blocked
        ? Promise.reject(new Error('The original filename is in use'))
        : true,
    redo: () => true,
  })
  await expect(history.run('undo')).rejects.toThrow(
    'The original filename is in use'
  )
  expect(history.canUndo.peek()).toBe(true)
  expect(history.canRedo.peek()).toBe(false)

  blocked = false
  await expect(history.run('undo')).resolves.toBe(true)
  expect(history.canRedo.peek()).toBe(true)
  opening.abort()
  await expect(history.run('redo')).resolves.toBe(false)
  expect(history.canRedo.peek()).toBe(false)
})

it('drops redo when a new edit branches project history', async () => {
  const history = createProjectHistory(new AbortController().signal)
  const first = addEditor(history)
  first.dispatch({ changes: { from: 0, insert: 'a' }, userEvent: 'input.type' })
  history.record({ undo: () => true, redo: () => true })
  await history.run('undo')
  expect(history.canRedo.peek()).toBe(true)
  first.dispatch({ changes: { from: 1, insert: 'b' }, userEvent: 'input.type' })
  expect(history.canRedo.peek()).toBe(false)
  await history.run('undo')
  expect(first.contents.peek()).toBe('a')
})

it('preserves project history without letting preview shortcuts change the model', async () => {
  const preview = signal(true)
  const history = createProjectHistory(new AbortController().signal, preview)
  let value = 1
  history.record({
    undo: () => {
      value = 0
      return true
    },
    redo: () => {
      value = 1
      return true
    },
  })
  expect(history.canUndo.value).toBe(false)
  expect(await history.run('undo')).toBe(false)
  expect(value).toBe(1)
  preview.value = false
  expect(await history.run('undo')).toBe(true)
  preview.value = true
  expect(history.canRedo.value).toBe(false)
  expect(await history.run('redo')).toBe(false)
  expect(value).toBe(0)
  preview.value = false
  expect(await history.run('redo')).toBe(true)
  expect(value).toBe(1)
})

it('keeps focused undo and redo local while the header retains project history', async () => {
  const history = createProjectHistory(new AbortController().signal)
  const first = addEditor(history)
  const second = addEditor(history)
  first.dispatch({ changes: { from: 0, insert: 'first' } })
  second.dispatch({ changes: { from: 0, insert: 'second' } })
  expect(await history.run('undo', first)).toBe(true)
  expect(await history.run('undo', first)).toBe(false)
  expect(first.contents.peek()).toBe('')
  expect(second.contents.peek()).toBe('second')
  expect(await history.run('undo')).toBe(true)
  expect(await history.run('redo', first)).toBe(true)
  expect(first.contents.peek()).toBe('first')
  expect(second.contents.peek()).toBe('')
  expect(await history.run('redo')).toBe(true)
  expect(second.contents.peek()).toBe('second')
})

it('blocks local replay at a group boundary without blocking independent documents', async () => {
  const history = createProjectHistory(new AbortController().signal)
  const first = addEditor(history)
  const second = addEditor(history)
  const other = addEditor(history)
  const insert = (document: typeof first, text: string) =>
    document.dispatch({
      changes: { from: 0, insert: text },
      annotations: isolateHistory.of('full'),
    })
  insert(first, 'older')
  insert(other, 'unrelated')
  const replay = (direction: 'undo' | 'redo') => {
    history.replayMember(first, direction)
    history.replayMember(second, direction)
    return true
  }
  history.recordGroup(
    { undo: () => replay('undo'), redo: () => replay('redo') },
    () => {
      insert(first, 'a')
      insert(second, 'b')
    }
  )
  expect(await history.run('undo', first)).toBe(false)
  expect(first.undo()).toBe(false)
  expect(second.undo()).toBe(false)
  expect(await history.run('undo', other)).toBe(true)
  expect(await history.run('undo')).toBe(true)
  expect(first.contents.peek()).toBe('older')
  expect(second.contents.peek()).toBe('')
  expect(first.redo()).toBe(false)
  expect(await history.run('redo', second)).toBe(false)
  expect(await history.run('redo')).toBe(true)
  expect(first.contents.peek()).toBe('aolder')
  expect(second.contents.peek()).toBe('b')
})
