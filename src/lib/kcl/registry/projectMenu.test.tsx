import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { signal } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'
import { createContextualCommands } from '@src/lib/commands/contextual'
import {
  ModelActionMenuItem,
  modelingProjectMenuActions,
} from '@src/lib/kcl/registry/projectMenu'
import { MachineManager } from '@src/lib/MachineManager'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import {
  commandSystemService,
  contextualCommandsService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import { provide, Registry } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(cleanup)
function setup() {
  const projects = createProjectSessionService({
    readFile: async () => new Uint8Array(),
    writeFile: async () => {},
  })
  const session = projects.openProject({
    contents: { name: 'part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const contextual = createContextualCommands()
  const openCommand = vi.fn()
  const close = vi.fn()
  const command: Command = {
    name: 'Export',
    groupId: 'modeling',
    scopes: ['mode-modeling'],
    needsReview: false,
    onSubmit: () => {},
  }
  const addView = (
    source: string | undefined,
    projectLifetime = session.signal
  ) => {
    const path = signal(source)
    const commands = signal([command])
    const registration = contextual.register({
      document: {
        projectLifetime,
        get path() {
          return path.value
        },
      },
      commands,
      scopes: signal([]),
    })
    return { path, registration, commands }
  }
  const show = () =>
    render(
      <ul>
        <ModelActionMenuItem
          session={session}
          registrations={contextual.registrations}
          openCommand={openCommand}
          className=""
          close={close}
          action="Export"
        />
      </ul>
    )
  return {
    contextual,
    session,
    projects,
    openCommand,
    close,
    command,
    addView,
    show,
  }
}

it('uses the matching view and ignores a previous project session at the same path', () => {
  const { addView, show, command, close, contextual, openCommand } = setup()
  const matching = addView('/part/main.kcl')
  const previousLifetime = new AbortController()
  addView('/part/main.kcl', previousLifetime.signal)
  previousLifetime.abort()
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(contextual.active.peek()).toBe(matching.registration.source)
  expect(openCommand).toHaveBeenCalledWith(command)
  expect(close).toHaveBeenCalledOnce()
})

it('requires a destination when multiple Modeling views own models, even for the same source', () => {
  const { addView, show, command, contextual, openCommand } = setup()
  addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show()
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Export Modeling view' }),
    { target: { value: '2' } }
  )
  fireEvent.click(button)
  expect(contextual.active.peek()).toBe(second.registration.source)
  expect(openCommand).toHaveBeenCalledWith(command)
})

it('disables export when execution is unavailable and after the project closes', () => {
  const { addView, show, projects, command, openCommand } = setup()
  const view = addView('/part/main.kcl')
  view.commands.value = [{ ...command, disabled: true }]
  show()
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  projects.closeProject()
  fireEvent.click(button)
  expect(openCommand).not.toHaveBeenCalled()
})

it('does not switch the export destination when the chosen view closes', () => {
  const { addView, show, openCommand } = setup()
  addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show()
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Export Modeling view' }),
    { target: { value: '2' } }
  )
  act(second.registration.dispose)
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(openCommand).not.toHaveBeenCalled()
})

it('allows exporting an unnamed Modeling document owned by this project session', () => {
  const { addView, show, command, contextual, openCommand } = setup()
  const view = addView(undefined)
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(contextual.active.peek()).toBe(view.registration.source)
  expect(openCommand).toHaveBeenCalledWith(command)
})

it('updates a renamed source label without changing the chosen Modeling view', () => {
  const { addView, show, command, contextual, openCommand } = setup()
  addView('/part/first.kcl')
  const second = addView('/part/second.kcl')
  show()
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Export Modeling view' }),
    { target: { value: '2' } }
  )
  act(() => {
    second.path.value = '/part/renamed.kcl'
  })
  expect(
    screen.getByRole('option', { name: 'renamed.kcl (view 2)' })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('option', { name: 'second.kcl (view 2)' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(contextual.active.peek()).toBe(second.registration.source)
  expect(openCommand).toHaveBeenCalledWith(command)
})

it('runs Make through the selected contextual source once a machine is available', async () => {
  const { session, contextual, command, addView, close } = setup()
  const view = addView('/part/main.kcl')
  const make = { ...command, name: 'Make' }
  view.commands.value = [make]
  const manager = new MachineManager()
  const send = vi.fn()
  await using registry = new Registry()
  await registry.configure([
    modelingProjectMenuActions,
    provide(contextualCommandsService, contextual),
    provide(commandSystemService, { send } as unknown as CommandSystemService),
    provide(machineManagerService, { manager }),
  ])
  const item = registry
    .get(projectMenuItemsFacet)
    .find(({ id }) => id === 'kcl.make')
  if (!item) throw new Error('Missing Make contribution')
  const { Component } = item
  const wrapper = render(
    <Component session={session} className="" close={close} />
  )
  try {
    const button = screen.getByRole('button', { name: 'Make current part' })
    expect(button).toBeDisabled()
    act(() => {
      manager.machinesSignal.value = [
        { id: 'printer' } as MachineManager['machines'][number],
      ]
    })
    fireEvent.click(button)
    expect(contextual.active.peek()).toBe(view.registration.source)
    expect(send.mock.calls.map(([event]) => event)).toEqual([
      { type: 'Open' },
      { type: 'Select command', data: { command: make } },
    ])
    expect(close).toHaveBeenCalledOnce()
  } finally {
    wrapper.unmount()
    contextual.dispose()
  }
})
