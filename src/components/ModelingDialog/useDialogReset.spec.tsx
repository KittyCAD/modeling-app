import { EditorView } from '@codemirror/view'
import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useSelector } from '@xstate/react'
import { useRef } from 'react'
import { afterAll, afterEach, assert, beforeAll, expect, it, vi } from 'vitest'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import * as dialogArguments from '@src/components/ModelingDialog/arguments'
import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { getOnlySettingsFromContext } from '@src/machines/settingsMachine'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

const emptySelection = { graphSelections: [], otherSelections: [] }
let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>

beforeAll(async () => {
  world = await buildTheWorldAndNoEngineConnection()
})

afterEach(() => vi.restoreAllMocks())

afterAll(() => {
  world.commandBarActor.stop()
  world.settingsActor.stop()
  world.engineCommandManager.tearDown({
    route: 'user-requested',
    initiatedBy: 'client',
  })
})

function Harness() {
  const actor = world.commandBarActor
  const state = useSelector(actor, (snapshot) => snapshot)
  const resetting = useDialogReset(actor)
  const containerRef = useRef<HTMLDivElement>(null)
  const settings = getOnlySettingsFromContext(
    world.settingsActor.getSnapshot().context
  )
  return (
    <div ref={containerRef}>
      {!resetting && !state.matches('Closed') && (
        <ModelingDialog
          containerRef={containerRef}
          kclManager={world.kclManager}
          commands={{
            actor,
            send: (event) => actor.send(event),
            useState: () => useSelector(actor, (snapshot) => snapshot),
          }}
          settings={{
            actor: world.settingsActor,
            current: signal(settings),
            send: (event) => world.settingsActor.send(event),
            get: () => settings,
            useSettings: () => settings,
          }}
          wasmPromise={state.context.wasmInstancePromise}
          selectionRanges={emptySelection}
          modelingSend={() => {}}
        />
      )}
    </div>
  )
}

it('keeps a failed draft, resets for another edit, and discards its pending submission', async () => {
  const onSubmit = vi.fn()
  let failReview = true
  const command = {
    name: 'Dialog test',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    reviewValidation: async () =>
      failReview ? new Error('The codemod could not execute.') : undefined,
    operation: deferOperation(onSubmit),
    args: {
      name: { inputType: 'text', required: true },
      tag: { inputType: 'tagDeclarator', required: false },
      color: { inputType: 'color', required: true },
      detail: {
        inputType: 'string',
        required: false,
        dialog: { advanced: true },
      },
    },
  } satisfies Command
  const actor = world.commandBarActor
  actor.send({ type: 'Add commands', data: { commands: [command] } })
  const edit = (name: string) =>
    actor.send({
      type: 'Find and select command',
      data: {
        name: command.name,
        groupId: command.groupId,
        argDefaultValues: { name, nodeToEdit: name },
      },
    })
  edit('first')
  render(<Harness />)
  const name = await screen.findByRole('textbox', { name: 'Name *' })
  fireEvent.change(name, { target: { value: 'failed\ndraft' } })
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.change(screen.getByRole('textbox', { name: 'Detail' }), {
    target: { value: 'keep this' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  await screen.findByRole('alert')
  expect(name).toHaveValue('failed\ndraft')
  expect(screen.getByText('Advanced').parentElement).toHaveAttribute('open')
  expect(screen.getByRole('textbox', { name: 'Detail' })).toHaveValue(
    'keep this'
  )

  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const resolveArguments = dialogArguments.resolveArguments
  const resolving = vi
    .spyOn(dialogArguments, 'resolveArguments')
    .mockImplementationOnce(async (...args) => {
      await pending
      return resolveArguments(...args)
    })
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  expect(resolving).toHaveBeenCalledOnce()
  // Complete the previous submission while switching to the next edit.
  await act(async () => {
    edit('second')
    finish()
    await resolving.mock.results[0]?.value
    await Promise.resolve()
  })
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Name *' })).toHaveValue(
      'second'
    )
  )
  expect(screen.getByText('Advanced').parentElement).not.toHaveAttribute('open')

  expect(onSubmit).not.toHaveBeenCalled()
  expect(actor.getSnapshot().context.argumentsToSubmit.nodeToEdit).toBe(
    'second'
  )
  failReview = false
  fireEvent.change(screen.getByRole('textbox', { name: 'Name *' }), {
    target: { value: 'second\nline' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Tag' }), {
    target: { value: '$cap001' },
  })
  expect(screen.getByRole('textbox', { name: 'Tag' })).toHaveValue('cap001')
  expect(screen.getByLabelText('Color *')).toHaveValue('#000000')
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      name: 'second\nline',
      tag: 'cap001',
      color: '#000000',
      nodeToEdit: 'second',
      detail: undefined,
    })
  )
})

it.each([
  ['factor', '3 - 3'],
  ['x', '-0'],
  ['y', '0_'],
  ['z', '0'],
])('blocks a zero Scale %s until corrected', async (field, value) => {
  const onSubmit = vi.fn()
  const command: Command = {
    name: 'Scale',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    operation: deferOperation(onSubmit),
    args: { [field]: { inputType: 'kcl', required: false } },
  }
  const actor = world.commandBarActor
  actor.send({ type: 'Open' })
  actor.send({
    type: 'Select command',
    data: { command, argDefaultValues: { [field]: value } },
  })
  render(<Harness />)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Scale cannot be zero.'
  )
  const submit = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Submit',
  })
  expect(submit).toBeDisabled()
  const resolve = vi.spyOn(dialogArguments, 'resolveArguments')
  assert(submit.form)
  fireEvent.submit(submit.form)
  expect(resolve).not.toHaveBeenCalled()

  const editor = EditorView.findFromDOM(screen.getByRole('textbox'))
  assert(editor)
  editor.contentDOM.blur()
  await act(async () => {
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: '-0.00001' },
    })
  })
  await waitFor(() => expect(submit).toBeEnabled())
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(submit)
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
})
