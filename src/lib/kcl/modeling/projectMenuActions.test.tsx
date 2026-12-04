import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { signal } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'
import { createModelingMenuTargets } from '@src/lib/kcl/modeling/projectMenuActions'
import { ModelActionMenuItem } from '@src/lib/kcl/registry/projectMenu'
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
  const targets = createModelingMenuTargets()
  const close = vi.fn()
  const command: Command = {
    name: 'Export',
    groupId: 'modeling',
    scopes: ['mode-modeling'],
    needsReview: false,
    onSubmit: () => {},
  }
  const addView = (source: string | undefined, projectRoot = '/part') => {
    const path = signal(source)
    const select = vi.fn()
    const commands = signal([command])
    const release = targets.register({
      projectRoot,
      get source() {
        return path.value
      },
      commands,
      select,
    })
    return { source: path, select, commands, release }
  }
  const show = () =>
    render(
      <ul>
        <ModelActionMenuItem
          session={session}
          targets={targets}
          className=""
          close={close}
          action="Export"
        />
      </ul>
    )
  return { targets, session, projects, close, command, addView, show }
}

it('exports through the only matching view and ignores models from another project', () => {
  const { addView, show, command, close } = setup()
  const matching = addView('/part/main.kcl')
  const unrelated = addView('/other/main.kcl', '/other')
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(matching.select).toHaveBeenCalledWith(command)
  expect(unrelated.select).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('requires a destination when multiple Modeling views own models, even for the same source', () => {
  const { addView, show, command } = setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show()
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Export Modeling view' }),
    { target: { value: '2' } }
  )
  fireEvent.click(button)
  expect(first.select).not.toHaveBeenCalled()
  expect(second.select).toHaveBeenCalledWith(command)
})

it('disables export when execution is unavailable and after the project closes', () => {
  const { addView, show, projects, command } = setup()
  const view = addView('/part/main.kcl')
  view.commands.value = [{ ...command, disabled: true }]
  show()
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  projects.closeProject()
  fireEvent.click(button)
  expect(view.select).not.toHaveBeenCalled()
})

it('does not switch the export destination when the chosen view closes', () => {
  const { addView, show } = setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show()
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Export Modeling view' }),
    { target: { value: '2' } }
  )
  act(second.release)
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(first.select).not.toHaveBeenCalled()
  expect(second.select).not.toHaveBeenCalled()
})

it('allows exporting an unnamed Modeling document owned by this project session', () => {
  const { addView, show, command } = setup()
  const view = addView(undefined)
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(view.select).toHaveBeenCalledWith(command)
})

it('updates a renamed source label without changing the chosen Modeling view', () => {
  const { addView, show, command } = setup()
  const first = addView('/part/first.kcl')
  const second = addView('/part/second.kcl')
  show()
  fireEvent.change(
    screen.getByRole('combobox', { name: 'Export Modeling view' }),
    { target: { value: '2' } }
  )
  act(() => {
    second.source.value = '/part/renamed.kcl'
  })
  expect(
    screen.getByRole('option', { name: 'renamed.kcl (view 2)' })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('option', { name: 'second.kcl (view 2)' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(second.select).toHaveBeenCalledWith(command)
  expect(first.select).not.toHaveBeenCalled()
})
