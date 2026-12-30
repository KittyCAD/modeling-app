import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import CodexArea from '@src/lib/codex/CodexArea'
import type { Reply, Run } from '@src/lib/codex/ipc'
import { combineSources } from '@src/lib/editorProblems/diagnostics'
import { createEditorDocument } from '@src/lib/editors/document'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/hooks/useResolvedTheme', () => ({
  useResolvedTheme: () => 'light',
}))
vi.mock('@src/lib/navigation/NavigationView', () => ({ Link: 'a' }))
const run = vi.hoisted(() => vi.fn<Run>())
vi.mock('@src/lib/codex/ipc', () => ({ desktopCodex: () => run }))

function setup() {
  const sessions = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const opening = sessions.openProject({
    contents: { name: 'part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const { document, dispose } = createEditorDocument('width = 30')
  const src = signal('/part/nested/main.kcl')
  const readOnly = signal(false)
  const active: EditorAreaGroup = {
    id: Symbol(),
    element: signal(undefined),
    codeView: signal(undefined),
    editor: Object.assign(document, {
      id: Symbol(),
      src,
      readOnly,
      classification: signal({ languageId: 'kcl' }),
    }),
  }
  const diagnostics = signal(
    combineSources([
      {
        kind: 'execution',
        read: () => [
          { severity: 'warning', from: 0, to: 5, message: 'Check width' },
        ],
      },
    ])
  )
  const lifetime = new AbortController()
  const props = { opening, active, diagnostics, lifetime: lifetime.signal }
  const view = render(<CodexArea {...props} />)
  return { document, readOnly, src, sessions, view, props, dispose, lifetime }
}

const edit: Reply = {
  kind: 'ask',
  threadId: 'one',
  text: 'Wider base',
  kcl: 'width = 45',
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
function ask() {
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Make it wider' },
  })
  click('Send')
}

beforeEach(() => {
  run.mockReset().mockResolvedValue(edit)
})

it('reviews the open buffer, applies one undoable edit and continues the chat', async () => {
  const { document } = setup()
  act(() => document.dispatch({ changes: { from: 8, to: 10, insert: '32' } }))
  ask()
  await screen.findByText('Wider base')
  expect(run.mock.calls[0][0]).toMatchObject({
    file: 'nested/main.kcl',
    contents: 'width = 32',
    diagnostics: ['warning at offset 0: Check width'],
  })
  expect(document.contents.value).toBe('width = 32')
  click('Apply edit')
  expect(document.contents.value).toBe('width = 45')
  act(() => {
    document.undo()
  })
  expect(document.contents.value).toBe('width = 32')
  run.mockResolvedValue({ ...edit, text: 'Previous dimension', kcl: null })
  ask()
  await screen.findByText('Previous dimension')
  expect(run.mock.calls[1][0]).toMatchObject({
    threadId: 'one',
    contents: 'width = 32',
  })
  expect(screen.queryByText('Apply edit')).toBeNull()
})

it('blocks changed, renamed, read-only and replaced documents', async () => {
  const { document, readOnly, src, view, props } = setup()
  ask()
  const button = await screen.findByRole('button', { name: 'Apply edit' })
  act(() => {
    readOnly.value = true
  })
  expect(button).toBeDisabled()
  act(() => {
    readOnly.value = false
    src.value = '/part/new.kcl'
  })
  expect(button).toBeDisabled()
  act(() => {
    src.value = '/part/nested/main.kcl'
  })
  expect(button).toBeEnabled()
  const replacement = {
    ...props.active,
    editor: { ...props.active.editor, id: Symbol() },
  }
  view.rerender(<CodexArea {...props} active={replacement} />)
  expect(button).toBeDisabled()
  view.rerender(<CodexArea {...props} />)
  act(() => document.dispatch({ changes: { from: 10, insert: '0' } }))
  expect(button).toBeDisabled()
  click('Discard')
  expect(document.contents.value).toBe('width = 300')
})

it('ignores a stopped reply and keeps the prompt available to retry', async () => {
  const delayed = Promise.withResolvers<Reply>()
  run.mockReturnValueOnce(delayed.promise)
  setup()
  ask()
  click('Stop')
  expect(run.mock.calls[0][1].aborted).toBe(true)
  expect(screen.getByRole('textbox')).toHaveValue('Make it wider')
  await act(async () => delayed.resolve(edit))
  expect(screen.queryByText('Apply edit')).toBeNull()
})

it('closes the old connection on project change and clears the chat', () => {
  run.mockReturnValue(new Promise(() => {}))
  const { view, props, sessions } = setup()
  ask()
  const other = sessions.openProject({
    contents: { name: 'other', path: '/other', children: [] },
    metadata: { title: 'Other', readWriteAccess: true },
  })
  view.rerender(<CodexArea {...props} opening={other} />)
  expect(run.mock.calls[0][1].aborted).toBe(true)
  expect(screen.getByRole('textbox')).toHaveValue('')
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
})

it('resumes saved chats, then starts a separate thread on request', async () => {
  run
    .mockResolvedValueOnce({
      kind: 'list',
      chats: [{ id: 'saved', title: 'Bracket' }],
    })
    .mockResolvedValueOnce({
      kind: 'read',
      messages: [{ role: 'assistant', text: 'Original bracket' }],
    })
    .mockResolvedValueOnce({
      kind: 'ask',
      threadId: 'saved',
      text: 'Updated bracket',
      kcl: null,
    })
  setup()
  click('Recent chats')
  fireEvent.click(await screen.findByText('Bracket'))
  await screen.findByText('Original bracket')
  ask()
  await screen.findByText('Updated bracket')
  expect(run.mock.calls[2][0]).toMatchObject({ threadId: 'saved' })
  click('New chat')
  expect(screen.queryByText('Original bracket')).toBeNull()
  ask()
  await screen.findByText('Apply edit')
  expect(run.mock.calls[3][0]).toMatchObject({ threadId: undefined })
})

it('cancels work on plugin removal even before the Area unmounts', async () => {
  const delayed = Promise.withResolvers<Reply>()
  run.mockReturnValueOnce(delayed.promise)
  const { lifetime } = setup()
  ask()
  lifetime.abort()
  expect(run.mock.calls[0][1].aborted).toBe(true)
  await act(async () => delayed.resolve(edit))
  expect(screen.queryByText('Apply edit')).toBeNull()
})

it('preserves a failed prompt and never attempts to send files outside the project', async () => {
  run.mockResolvedValueOnce({ error: 'Sign in with ChatGPT.' })
  const { src } = setup()
  ask()
  await screen.findByText('Sign in with ChatGPT.')
  expect(screen.getByRole('textbox')).toHaveValue('Make it wider')
  act(() => {
    src.value = '/elsewhere/main.kcl'
  })
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
})
