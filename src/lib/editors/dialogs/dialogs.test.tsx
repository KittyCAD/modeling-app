import { signal } from '@preact/signals-core'
import { createEditorDialogs } from '@src/lib/editors/dialogs/dialogs'
import { EditorDialogsHost } from '@src/lib/editors/dialogs/EditorDialogsHost'
import { editorDialogViewsFacet } from '@src/lib/editors/dialogs/registry/contract'
import { createEditorDocument } from '@src/lib/editors/document'
import {
  editorTools,
  editorRefactorings,
} from '@src/lib/editors/tools/registry/contract'
import { createAreaTools } from '@src/lib/editors/tools/tools'
import { act, render, fireEvent, screen } from '@testing-library/react'
import { Registry, contribute } from 'plankton'
import { it, expect } from 'vitest'

it('keeps the same draft across contributed and code views and applies only accepted input', async () => {
  const registry = new Registry()
  const doc = createEditorDocument('original')
  const editor = Object.assign(doc.document, {
    id: Symbol(),
    src: signal('file.md'),
    readOnly: signal(false),
    classification: signal(undefined),
  })
  await registry.configure([
    contribute(editorDialogViewsFacet, () => ({
      id: 'form',
      title: 'Form',
      documentType: 'sample.title',
      Component: ({ draft }) => (
        <button
          type="button"
          onClick={() =>
            draft.dispatch({ changes: { from: 0, insert: 'New ' } })
          }
        >
          Prefix
        </button>
      ),
    })),
    contribute(editorTools, () => ({
      id: 'rename',
      title: 'Rename',
      area: 'markdown',
      refactoring: 'replace',
      collect: ({ source }, _, dialog) =>
        dialog({
          title: 'Title',
          documentType: 'sample.title',
          contents: source,
          parse: (text) => text.trim() || new Error('Enter a title.'),
        }),
    })),
    contribute(editorRefactorings, () => ({
      id: 'replace',
      async plan(_, args) {
        return String(args)
      },
    })),
  ])
  const tools = createAreaTools(
    {
      tools: registry.observe(editorTools),
      refactorings: registry.observe(editorRefactorings),
      dialogViews: registry.observe(editorDialogViewsFacet),
    },
    { editor, areaId: Symbol(), area: 'markdown', selection: signal(0) }
  )
  const result = tools.run('rename')
  const host = render(<EditorDialogsHost dialogs={tools.dialogs} />)
  try {
    fireEvent.click(screen.getByText('Prefix'))
    fireEvent.change(screen.getByLabelText('Dialog view'), {
      target: { value: '' },
    })
    const code = screen.getByLabelText('Code')
    expect(code).toHaveProperty('value', 'New original')
    fireEvent.change(code, { target: { value: ' ' } })
    fireEvent.click(screen.getByText('Submit'))
    await screen.findByText('Enter a title.')
    expect(editor.contents.peek()).toBe('original')
    fireEvent.change(code, { target: { value: 'accepted' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Submit'))
      expect(await result).toBeUndefined()
    })
    expect(editor.contents.peek()).toBe('accepted')
    host.unmount()
    const obsolete = tools.run('rename')
    const draft = tools.dialogs.active.peek()?.draft
    editor.dispatch({ changes: { from: 0, insert: 'changed ' } })
    expect(await obsolete).toBeInstanceOf(Error)
    expect(draft?.signal.aborted).toBe(true)
    expect(tools.dialogs.active.peek()).toBeUndefined()
  } finally {
    host.unmount()
    doc.dispose()
    await registry.dispose()
  }
})

it('ignores late validation after edits and cancels the next attempt on disposal', async () => {
  const dialogs = createEditorDialogs()
  const owner = new AbortController()
  const attempts: AbortSignal[] = []
  const result = dialogs.forInvocation(owner.signal)({
    title: 'Title',
    documentType: 'title',
    contents: 'old',
    parse: async (text, signal) => {
      attempts.push(signal)
      return text
    },
  })
  const active = dialogs.active.peek()
  if (!active) throw new Error('Expected a dialog')
  const pending = active.submit()
  active.draft.dispatch({ changes: { from: 0, insert: 'new ' } })
  await pending
  expect(attempts[0].aborted).toBe(true)
  expect(dialogs.active.peek()).toBe(active)
  const retry = active.submit()
  owner.abort()
  await retry
  expect(attempts[1].aborted).toBe(true)
  expect(await result).toBeInstanceOf(Error)
  expect(active.draft.signal.aborted).toBe(true)
})
