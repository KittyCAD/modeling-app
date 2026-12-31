import type { PortalProject, PortalProjects } from '@src/lib/playground/bridge'
import PortalPanel from '@src/lib/playground/PortalPanel'
import type { PortalRequest } from '@src/lib/playground/standalone/remoteScene'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const machine: PortalProject = { title: 'Gearbox', workspace: 'design' }
const lake: PortalProject = { title: 'Pinewater', workspace: 'playground' }
const editing: PortalRequest = {
  id: 't01',
  name: 'Workbench',
  defaultName: 'Portal 1',
  enter: false,
}
const entering = { ...editing, enter: true }
const button = (name: string) => screen.getByRole('button', { name })
const input = () => screen.getByRole('textbox', { name: 'Portal name' })

function setup(request = editing, project?: PortalProject, blocked = false) {
  const close = vi.fn()
  const projects = {
    load: vi.fn<PortalProjects['load']>().mockReturnValue(project),
    choose: vi.fn<PortalProjects['choose']>(),
    save: vi.fn<PortalProjects['save']>(),
    open: vi.fn<PortalProjects['open']>(),
  }
  const view = (next: PortalRequest, busy: boolean) => (
    <PortalPanel
      request={next}
      projects={projects}
      blocked={busy}
      close={close}
    />
  )
  const { rerender } = render(view(request, blocked))
  return {
    projects,
    close,
    update: (next: PortalRequest, busy = false) => rerender(view(next, busy)),
  }
}

it('stages the name and project together and saves only after confirmation', async () => {
  const { projects, close } = setup()
  expect(screen.getByRole('dialog', { name: 'Edit portal' })).toBeVisible()
  expect(input()).toHaveFocus()
  expect(input()).toHaveAttribute('maxlength', '28')
  expect(screen.getByText('Not linked')).toBeVisible()
  fireEvent.change(input(), { target: { value: '  Workshop  ' } })
  projects.choose.mockResolvedValue(machine)
  fireEvent.click(button('Link project'))
  expect(await screen.findByText('Gearbox')).toBeVisible()
  expect(screen.getByText('Design')).toBeVisible()
  expect(projects.save).not.toHaveBeenCalled()
  expect(projects.open).not.toHaveBeenCalled()
  fireEvent.click(button('Save'))
  expect(projects.save).toHaveBeenCalledWith('t01', machine, undefined)
  expect(close).toHaveBeenCalledWith({ name: 'Workshop', linked: true })
})

it('discards staged changes when the native Escape action cancels the dialog', async () => {
  const { projects, close } = setup(editing, machine)
  projects.choose.mockResolvedValue(lake)
  fireEvent.click(button('Change'))
  expect(await screen.findByText('Pinewater')).toBeVisible()
  fireEvent.change(input(), { target: { value: 'New name' } })
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true })
  )
  expect(close.mock.calls).toEqual([[]])
  expect(projects.save).not.toHaveBeenCalled()
  expect(projects.open).not.toHaveBeenCalled()
})

it('restores a blank name without rewriting an existing link', () => {
  const { projects, close } = setup(editing, machine)
  fireEvent.change(input(), { target: { value: '   ' } })
  fireEvent.click(button('Save'))
  expect(projects.save).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledWith({ name: 'Portal 1', linked: true })
})

it('reveals the built-in destination when editing and unlinking a local project', () => {
  const { projects, close } = setup(
    { ...entering, destination: 'moonvale' },
    machine
  )
  expect(screen.queryByText('moonvale')).toBeNull()
  fireEvent.click(button('Edit portal'))
  expect(input()).toHaveFocus()
  fireEvent.click(button('Unlink'))
  expect(screen.getByText('moonvale')).toBeVisible()
  expect(projects.save).not.toHaveBeenCalled()
  fireEvent.click(button('Save'))
  expect(projects.open).not.toHaveBeenCalled()
  expect(projects.save).toHaveBeenCalledWith('t01', undefined, undefined)
  expect(close).toHaveBeenCalledWith({ name: 'Workbench', linked: false })
})

it('keeps edits on screen after picker and save errors', async () => {
  const { projects, close } = setup(entering)
  projects.choose.mockResolvedValueOnce(new Error('Choose a Zoo folder.'))
  fireEvent.click(button('Link project'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Choose a Zoo folder.'
  )
  projects.choose.mockResolvedValueOnce(lake)
  fireEvent.click(button('Link project'))
  await screen.findByText('Pinewater')
  projects.save.mockReturnValueOnce(new Error('Storage is full.'))
  fireEvent.click(button('Save'))
  expect(screen.getByRole('alert')).toHaveTextContent('Storage is full.')
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(button('Save'))
  expect(close).toHaveBeenCalledWith({ name: 'Workbench', linked: true })
})

it('requires an explicit open after editing finishes and allows retry', async () => {
  const { projects, close, update } = setup(entering, lake, true)
  expect(screen.getByRole('dialog', { name: 'Open project?' })).toBeVisible()
  expect(button('Cancel')).toHaveFocus()
  expect(button('Open project')).toBeDisabled()
  expect(screen.getByRole('status')).toHaveTextContent(
    'Finish the current edit'
  )
  expect(screen.getByText('Pinewater')).toBeVisible()
  expect(screen.getByText('Play')).toBeVisible()
  update(entering)
  expect(projects.open).not.toHaveBeenCalled()
  projects.open.mockResolvedValueOnce(new Error('Folder moved.'))
  fireEvent.click(button('Open project'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Folder moved.')
  expect(close).not.toHaveBeenCalled()
  projects.open.mockResolvedValueOnce(undefined)
  fireEvent.click(button('Open project'))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(projects.open).toHaveBeenLastCalledWith(
    't01',
    lake,
    expect.any(AbortSignal)
  )
  expect(projects.save).not.toHaveBeenCalled()
})

it('ignores a pending selection after switching to another portal', async () => {
  const { projects, close, update } = setup()
  const pending = Promise.withResolvers<PortalProject>()
  projects.choose.mockReturnValue(pending.promise)
  fireEvent.click(button('Link project'))
  expect(button('Save')).toBeDisabled()
  update({ ...editing, id: 't02', name: 'Packaging' })
  await act(async () => pending.resolve(lake))
  expect(input()).toHaveValue('Packaging')
  expect(screen.getByText('Not linked')).toBeVisible()
  fireEvent.click(button('Cancel'))
  expect(close.mock.calls).toEqual([[]])
  expect(projects.save).not.toHaveBeenCalled()
})

it('does not close another dialog after a late open completes', async () => {
  const { projects, close, update } = setup(entering, lake)
  const pending = Promise.withResolvers<undefined>()
  projects.open.mockReturnValue(pending.promise)
  fireEvent.click(button('Open project'))
  fireEvent.click(button('Cancel'))
  expect(projects.open.mock.calls[0][2]?.aborted).toBe(true)
  update(editing)
  await act(async () => pending.resolve(undefined))
  expect(close).toHaveBeenCalledOnce()
  expect(input()).toHaveFocus()
})
