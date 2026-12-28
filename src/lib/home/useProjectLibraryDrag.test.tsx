import {
  render,
  screen,
  fireEvent,
  createEvent,
  cleanup,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useProjectLibraryDrag } from '@src/lib/home/useProjectLibraryDrag'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

afterEach(cleanup)

it('keeps eligible library rows as single drop targets only during a drag and confirms a copy to the receiving library', () => {
  const project: ProjectCatalogEntry = {
    id: 'shaft',
    name: 'Shaft',
    source: 'remote',
    status: 'cloud-only',
    readWriteAccess: true,
  }
  const sourceLibrary = {
    id: 'source',
    title: 'Personal',
    type: 'cloud',
    path: '/source',
  }
  const destination = { ...sourceLibrary, id: 'team', title: 'Team' }
  const copy = vi.fn()
  function Browser() {
    const drag = useProjectLibraryDrag({
      projects: [project],
      projectActions: {
        canDuplicateToLibrary: () => true,
        getDuplicateToLibraryTargets: () => [
          { sourceLibrary, library: destination },
        ],
      },
      onDuplicateToLibrary: copy,
      canImportToLibrary: () => false,
      onImportToLibrary: vi.fn(),
    })
    return (
      <>
        <ul>
          <li {...drag.getProjectCardDragProps(project)}>Shaft</li>
        </ul>
        <section
          aria-label="Team"
          {...drag.getLibraryDropTargetProps(destination)}
        >
          <span>Details</span>
        </section>
        <section
          aria-label="Personal"
          {...drag.getLibraryDropTargetProps(sourceLibrary)}
        />
      </>
    )
  }
  render(<Browser />)
  const dataTransfer = {
    types: [],
    clearData: vi.fn(),
    setData: vi.fn(),
    setDragImage: vi.fn(),
    getData: () => JSON.stringify({ projectId: project.id }),
    dropEffect: 'none',
  }
  const team = screen.getByRole('region', { name: 'Team' })
  const personal = screen.getByRole('region', { name: 'Personal' })
  const target = 'data-project-drag-target'
  expect(team).not.toHaveAttribute(target)
  fireEvent.dragStart(screen.getByText('Shaft'), { dataTransfer })
  expect(team).toHaveAttribute(target)
  expect(personal).not.toHaveAttribute(target)
  const over = createEvent.dragOver(team, { dataTransfer })
  fireEvent(team, over)
  expect(over.defaultPrevented).toBe(true)
  expect(over).toHaveProperty('dataTransfer.dropEffect', 'copy')
  fireEvent.drop(team, { dataTransfer })
  expect(copy).toHaveBeenCalledExactlyOnceWith(project, destination.id)
  expect(team).not.toHaveAttribute(target)
})
