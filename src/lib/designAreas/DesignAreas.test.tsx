import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { Composer } from '@src/lib/designAreas/Composer'
import Cad from '@src/lib/designAreas/Cad'
import { Manufacturing, Interface } from '@src/lib/designAreas/DesignAreas'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'

const entries = [
  {
    id: 'a',
    name: 'Bearing',
    modified: 100,
    localProjectPath: '/bearing',
    kclFileCount: 1,
  },
  {
    id: 'b',
    name: 'Hub',
    modified: 200,
    remoteProjectId: 'hub',
    kclFileCount: 3,
  },
]

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      observe: (facet: unknown) => ({
        value: facet === homeProjectEntriesFacet ? entries : [],
      }),
      required: () => ({ watchRemoteThumbnail: vi.fn() }),
    },
  }),
}))
vi.mock('@src/hooks/useProjectThumbnailUrl', () => ({
  useProjectThumbnailUrl: () => '',
}))

afterEach(cleanup)

it('lists the latest library projects first with their workspace links', () => {
  render(
    <MemoryRouter>
      <Cad />
    </MemoryRouter>
  )
  const [hub, bearing] = screen.getAllByRole('link')
  expect(hub.textContent).toContain('Hub3 files')
  expect(hub.getAttribute('href')).toContain('/project/hub')
  expect(bearing.textContent).toContain('Bearing1 file')
  expect(bearing.getAttribute('href')).toContain('/local/')
})

it('switches the job preview for one copy at a time', () => {
  render(
    <>
      <Manufacturing />
      <Manufacturing />
    </>
  )
  fireEvent.click(screen.getAllByText('Show empty state')[0])
  const [empty, populated] = screen.getAllByRole('region')
  expect(within(empty).getByText('Want to manufacture a part?')).toBeTruthy()
  expect(within(empty).queryByText('Submit a New Job')).toBeNull()
  expect(within(populated).getByText('In production')).toBeTruthy()
  fireEvent.click(screen.getByText('Show sample jobs'))
  expect(screen.getAllByText('Submit a New Job')).toHaveLength(2)
})

it('keeps all six Interface destinations in preview mode', () => {
  render(<Interface />)
  const buttons = screen.getAllByRole('button')
  expect(buttons).toHaveLength(6)
  for (const button of buttons)
    expect(button.getAttribute('aria-disabled')).toBe('true')
})

it('keeps Composer drafts local to each copy with no active actions', () => {
  render(
    <>
      <Composer />
      <Composer />
    </>
  )
  const [first, second] = screen.getAllByRole('textbox', {
    name: 'Message Zookeeper',
  })
  fireEvent.change(first, { target: { value: 'Round the corners' } })
  fireEvent.click(screen.getAllByRole('button', { name: 'Send message' })[0])
  expect(screen.getByDisplayValue('Round the corners')).toBe(first)
  expect(screen.getByDisplayValue('')).toBe(second)
  for (const button of screen.getAllByRole('button')) {
    expect(button.getAttribute('aria-disabled')).toBe('true')
  }
})
