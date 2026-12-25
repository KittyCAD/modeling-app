import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useSelector } from '@xstate/react'
import { useRef } from 'react'
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import * as dialogArguments from '@src/components/ModelingDialog/arguments'
import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import type { Artifact } from '@src/lang/wasm'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { modelingMachineCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { isArray } from '@src/lib/utils'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { getOnlySettingsFromContext } from '@src/machines/settingsMachine'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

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

function Harness({
  selectionRanges = { graphSelections: [], otherSelections: [] },
}: {
  selectionRanges?: Selections
}) {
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
          wasmPromise={world.kclManager.wasmInstancePromise}
          selectionRanges={selectionRanges}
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
    onSubmit,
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

it('blocks Hole on a fillet until a flat face is selected', async () => {
  const onSubmit = vi.fn()
  const config = modelingMachineCommandConfig.Hole
  assert(config && !isArray(config) && config.args?.face)
  const command = {
    // Validation follows the configured face argument even under a different command name.
    name: 'Test hole',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    onSubmit,
    args: config.args,
  } satisfies Command

  const fillet: Artifact = {
    type: 'edgeCut',
    id: 'fillet',
    subType: 'fillet',
    edgeIds: [],
    codeRef: { range: [1, 2, 0], pathToNode: [], nodePath: { steps: [] } },
  }
  const chamfer: Artifact = { ...fillet, id: 'chamfer', subType: 'chamfer' }
  const face = (cut: Extract<Artifact, { type: 'edgeCut' }>): Selections => ({
    graphSelections: [
      { entityRef: { type: 'face', face_id: cut.id }, codeRef: cut.codeRef },
    ],
    otherSelections: [],
  })
  const actor = world.commandBarActor
  const graph = world.kclManager.artifactGraph
  graph.set(fillet.id, fillet)
  graph.set(chamfer.id, chamfer)
  onTestFinished(() => {
    graph.delete(fillet.id)
    graph.delete(chamfer.id)
  })
  actor.send({ type: 'Add commands', data: { commands: [command] } })
  actor.send({
    type: 'Find and select command',
    data: { name: command.name, groupId: command.groupId },
  })

  const { rerender } = render(<Harness selectionRanges={face(fillet)} />)
  await screen.findByRole('button', { name: 'Select Face' })
  const submit = screen.getByRole('button', { name: 'Submit' })
  expect(submit).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('Select a flat face.')

  rerender(<Harness selectionRanges={face(chamfer)} />)
  await waitFor(() => expect(submit).toBeEnabled())
  rerender(<Harness selectionRanges={face(fillet)} />)
  expect(submit).toBeDisabled()
  const resolve = vi.spyOn(dialogArguments, 'resolveArguments')
  const form = submit.closest('form')
  assert(form)
  // The KCL editor requests form submission directly on Enter.
  fireEvent.submit(form)
  expect(resolve).not.toHaveBeenCalled()

  rerender(<Harness selectionRanges={face(chamfer)} />)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await waitFor(() => expect(submit).toBeEnabled())
  fireEvent.click(submit)
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ face: face(chamfer) })
    )
  )
})
