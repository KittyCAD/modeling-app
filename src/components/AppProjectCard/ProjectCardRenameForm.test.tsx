import { ProjectCard } from '@kittycad/ui-components'
import { ProjectCardRenameForm } from '@src/components/AppProjectCard/ProjectCardRenameForm'
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)

function renderRename() {
  const dismiss = vi.fn()
  const submit = vi.fn((event: React.FormEvent) => event.preventDefault())
  render(
    <ProjectCard
      title="Bracket"
      href="#/local/bracket"
      isEditing
      renameForm={
        <ProjectCardRenameForm
          projectName="Bracket"
          onClick={(event) => event.stopPropagation()}
          onDismiss={dismiss}
          onSubmit={submit}
        />
      }
    />
  )

  return { dismiss, submit }
}

it('submits Enter once without following the project card link', () => {
  const { submit } = renderRename()
  const field = screen.getByRole('textbox', { name: 'Project name' })
  fireEvent.change(field, { target: { value: 'Axle' } })
  const enter = createEvent.keyDown(field, { key: 'Enter' })
  fireEvent(field, enter)

  expect(enter.defaultPrevented).toBe(true)
  expect(submit).toHaveBeenCalledOnce()
})

it('respects composition and form validation on Enter', () => {
  const { submit } = renderRename()
  const field = screen.getByRole('textbox', { name: 'Project name' })
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
  fireEvent.change(field, { target: { value: '' } })
  fireEvent.keyDown(field, { key: 'Enter' })

  expect(submit).not.toHaveBeenCalled()
})

it('cancels a rename without following the project card link', () => {
  const { dismiss, submit } = renderRename()
  const cancel = screen.getByRole('button', { name: 'Cancel' })
  const click = createEvent.click(cancel)
  fireEvent(cancel, click)

  expect(click.defaultPrevented).toBe(true)
  expect(dismiss).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
})
