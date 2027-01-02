import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { useSelector } from '@xstate/react'
import { useRef } from 'react'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
  useSingletons: vi.fn(),
}))
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import * as dialogArguments from '@src/components/ModelingDialog/arguments'
import { useSelectionLifecycle } from '@src/hooks/useSelectionLifecycle'
import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { getOnlySettingsFromContext } from '@src/machines/settingsMachine'
import { modelingMachine } from '@src/machines/modelingMachine'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>
const emptySelections = { graphSelections: [], otherSelections: [] }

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
          wasmPromise={world.kclManager.wasmInstancePromise}
          selectionRanges={emptySelections}
          modelingSend={() => {}}
        />
      )}
    </div>
  )
}

it('leaves picking alone when the modeling actor changes with the same filter', async () => {
  const { kclManager } = world
  const previous = kclManager.modelingSend
  const reset = vi.spyOn(kclManager, 'setSelectionFilterToDefault')
  const { unmount } = renderHook(() =>
    useSelectionLifecycle({
      arg: {
        inputType: 'selection',
        required: true,
        selectionTypes: ['wall'],
        multiple: false,
      },
      kclManager,
      wasmPromise: kclManager.wasmInstancePromise,
    })
  )
  try {
    kclManager.modelingSend = vi.fn()
    await act(async () => unmount())
    expect(reset).not.toHaveBeenCalled()
  } finally {
    kclManager.modelingSend = previous
  }
})

it('closes the owned dialog and preserves plane picking when a sketch starts', async () => {
  const { kclManager, commandBarActor } = world
  vi.spyOn(kclManager, 'showPlanes').mockResolvedValue(undefined)
  const hidePlanes = vi
    .spyOn(kclManager, 'hidePlanes')
    .mockResolvedValue(undefined)
  vi.spyOn(kclManager, '_isAstEmpty').mockReturnValue(false)
  vi.spyOn(kclManager.sceneInfra, 'animate').mockImplementation(() => {})
  const actor = createActor(modelingMachine, {
    input: { ...world, wasmInstance: world.instance },
  }).start()
  const command = {
    name: 'Plane picker test',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    machineActor: actor,
    useModelingDialog: true,
    needsReview: false,
    operation: deferOperation(vi.fn()),
    args: {
      profiles: {
        inputType: 'selection',
        required: true,
        selectionTypes: ['engineRegion'],
        multiple: true,
        selectionFilter: ['region'],
      },
    },
  } satisfies Command
  commandBarActor.send({ type: 'Add commands', data: { commands: [command] } })
  commandBarActor.send({
    type: 'Find and select command',
    data: { name: command.name, groupId: command.groupId },
  })
  render(<Harness />)
  try {
    await waitFor(() =>
      expect(kclManager.selectionFilter.value).toEqual(['region'])
    )
    hidePlanes.mockClear()
    await act(async () => {
      actor.send({ type: 'Enter sketch', data: { forceNewSketch: true } })
    })
    expect(actor.getSnapshot().matches('Sketch no face')).toBe(true)
    expect(screen.queryByTestId('modeling-dialog')).not.toBeInTheDocument()
    expect(hidePlanes).not.toHaveBeenCalled()
    expect(kclManager.selectionFilter.value).toEqual(['face', 'object'])
  } finally {
    actor.stop()
  }
})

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
