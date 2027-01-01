import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useSelector } from '@xstate/react'
import { useRef } from 'react'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import * as dialogArguments from '@src/components/ModelingDialog/arguments'
import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import type { Selection, Selections } from '@src/machines/modelingSharedTypes'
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

it('blocks an unresolved pattern copy in Fillet until the selection changes', async ({
  onTestFinished,
}) => {
  const graph = world.kclManager.artifactGraph
  graph.set('rack', {
    type: 'pattern',
    id: 'rack',
    subType: 'transform',
    sourceId: 'tube',
    copyIds: ['copy'],
    copyEdgeIds: ['rim'],
    copyFaceIds: ['top', 'outside'],
    codeRef: { range: [0, 1, 0], nodePath: { steps: [] }, pathToNode: [] },
  })
  onTestFinished(() => {
    graph.delete('rack')
    graph.delete('copy')
  })
  const onSubmit = vi.fn()
  const command: Command = {
    name: 'Fillet',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    operation: deferOperation(onSubmit),
    args: {
      selection: {
        inputType: 'selection',
        selectionTypes: ['segment'],
        required: true,
        multiple: true,
      },
    },
  }
  const actor = world.commandBarActor
  actor.send({ type: 'Open' })
  actor.send({ type: 'Select command', data: { command } })
  const copy: Selection = {
    entityRef: { type: 'edge', side_faces: ['top', 'outside'], end_faces: [] },
    engineEntityId: 'rim',
    engineTopologyFallback: { parentId: 'copy', primitiveIndex: 0 },
  }
  const dialog = (...graphSelections: Selection[]) => (
    <Harness selectionRanges={{ graphSelections, otherSelections: [] }} />
  )
  const { rerender } = render(dialog(copy))
  await screen.findByText('1 edge')
  const submit = screen.getByRole('button', { name: 'Submit' })
  expect(screen.getByRole('alert')).toHaveTextContent(
    /pattern copy.*original body/i
  )
  expect(submit).toBeDisabled()
  const resolve = vi.spyOn(dialogArguments, 'resolveArguments')
  fireEvent.submit(submit.closest('form')!)
  expect(resolve).not.toHaveBeenCalled()

  const original: Selection = {
    entityRef: {
      type: 'edge',
      side_faces: ['top1', 'outside1'],
      end_faces: [],
    },
    engineTopologyFallback: { parentId: 'tube', primitiveIndex: 0 },
  }
  rerender(dialog(original, { ...copy, engineTopologyFallback: undefined }))
  expect(submit).toBeDisabled()

  graph.set('copy', {
    type: 'sweep',
    id: 'copy',
    subType: 'extrusion',
    method: 'new',
    trajectoryId: null,
    consumed: false,
    surfaceIds: [],
    edgeIds: [],
    codeRef: { range: [0, 1, 0], nodePath: { steps: [] }, pathToNode: [] },
  })
  rerender(dialog(copy))
  expect(submit).toBeEnabled()
  graph.delete('copy')
  rerender(dialog(copy))
  expect(submit).toBeDisabled()
  rerender(dialog(original))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(submit).toBeEnabled()
  fireEvent.click(submit)
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
})
