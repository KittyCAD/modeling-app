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

it('cancels a rename without following the project card link', () => {
  const dismiss = vi.fn()
  const submit = vi.fn()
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

  const cancel = screen.getByRole('button', { name: 'Cancel' })
  const click = createEvent.click(cancel)
  fireEvent(cancel, click)

  expect(click.defaultPrevented).toBe(true)
  expect(dismiss).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
})
