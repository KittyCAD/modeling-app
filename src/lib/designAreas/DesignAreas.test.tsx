import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { RecentChats } from '@src/lib/designAreas/RecentChats'
import { Composer } from '@src/lib/designAreas/Composer'
import Design from '@src/lib/designAreas/Design'
import { Manufacturing, Interface } from '@src/lib/designAreas/DesignAreas'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'

const send = vi.fn()

const entries = [
  {
    id: 'a',
    name: 'Bearing',
    source: 'local',
    status: 'synced',
    modified: 100,
    localProjectPath: '/bearing',
    kclFileCount: 1,
  },
  {
    id: 'b',
    name: 'Hub',
    source: 'remote',
    status: 'cloud-only',
    modified: 200,
    remoteProjectId: 'hub',
    kclFileCount: 3,
  },
]

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    commands: { send },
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
      <Design />
    </MemoryRouter>
  )
  const [hub, bearing] = screen.getAllByRole('link')
  expect(hub.textContent).toContain('Hub3 files')
  expect(within(hub).getByText('Cloud')).toBeTruthy()
  expect(within(bearing).getByText('Local')).toBeTruthy()
  expect(within(bearing).getByText('Synced')).toBeTruthy()
  expect(hub.getAttribute('href')).toContain('/project/hub')
  expect(bearing.textContent).toContain('Bearing1 file')
  expect(bearing.getAttribute('href')).toContain('/local/')
})

it('previews an empty Design Area independently and restores its projects', () => {
  render(
    <MemoryRouter>
      <Design />
      <Design />
    </MemoryRouter>
  )
  const [first, second] = screen.getAllByRole('region')
  fireEvent.click(within(first).getByLabelText('Search projects'))
  fireEvent.change(within(first).getByRole('searchbox'), {
    target: { value: 'Hub' },
  })
  fireEvent.click(within(first).getByText('Show empty state'))
  expect(
    within(first).getByRole('heading', { name: 'Start designing with CAD.' })
  ).toBeTruthy()
  expect(within(first).queryByRole('combobox')).toBeNull()
  expect(within(first).queryByLabelText('Search projects')).toBeNull()
  expect(within(first).queryByText('Duplicate Project')).toBeNull()
  expect(within(first).getByText('Create Project')).toBeTruthy()
  expect(within(first).getByText('Import Project')).toBeTruthy()
  expect(within(first).queryByRole('link')).toBeNull()
  expect(within(second).getAllByRole('link')).toHaveLength(2)
  fireEvent.click(within(first).getByText('Show projects'))
  expect(within(first).getAllByRole('link')).toHaveLength(2)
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
  expect(
    within(empty)
      .getAllByRole('button')
      .map((b) => b.textContent)
  ).toEqual(['Submit a New Job', 'Manufacturing Portal'])
  expect(within(populated).getByText('In production')).toBeTruthy()
  fireEvent.click(screen.getByText('Show sample jobs'))
  expect(screen.getAllByText('In production')).toHaveLength(2)
})

it('keeps all six Interface destinations in preview mode', () => {
  render(<Interface />)
  const buttons = screen.getAllByRole('button')
  expect(buttons).toHaveLength(6)
  for (const button of buttons)
    expect(button.getAttribute('aria-disabled')).toBe('true')
})

it('shows sample chats only in the standalone Recent Chats Area', () => {
  render(
    <>
      <Composer />
      <RecentChats />
    </>
  )
  const composer = within(screen.getByRole('region', { name: 'Zookeeper' }))
  expect(composer.queryByRole('list')).toBeNull()
  expect(composer.queryByLabelText('Hide Recent Chats')).toBeNull()
  expect(composer.queryByLabelText('New chat')).toBeNull()
  expect(composer.queryByLabelText('Toggle project preview')).toBeNull()
  const history = within(screen.getByRole('region', { name: 'Recent Chats' }))
  expect(history.getAllByRole('listitem')).toHaveLength(6)
  expect(
    history
      .getByText('Bracket')
      .closest('button')
      ?.getAttribute('aria-disabled')
  ).toBe('true')
})

it('keeps Zookeeper drafts local to each copy with no active actions', () => {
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

it('shows all projects and all matches without pagination and resets on Escape', () => {
  const extra = Array.from({ length: 11 }, (_, i) => ({
    ...entries[0],
    id: String(i),
    name: 'Plate ' + i,
    modified: i + 300,
  }))
  entries.push(...extra)
  try {
    render(
      <MemoryRouter>
        <Design />
      </MemoryRouter>
    )
    expect(screen.getAllByRole('link')).toHaveLength(13)
    expect(screen.getByText('Bearing')).toBeTruthy()
    const toggle = screen.getByRole('button', { name: 'Search projects' })
    fireEvent.click(toggle)
    const input = screen.getByRole('searchbox')
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: ' bEaR ' } })
    expect(screen.getByRole('link').textContent).toContain('Bearing')
    fireEvent.change(input, { target: { value: 'missing' } })
    expect(screen.getByText('No matching projects')).toBeTruthy()
    fireEvent.change(input, { target: { value: 'plate' } })
    expect(screen.getAllByRole('link')).toHaveLength(11)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(document.activeElement).toBe(toggle)
    expect(screen.getAllByRole('link')).toHaveLength(13)
  } finally {
    entries.splice(-extra.length)
  }
})

it('sorts Design projects by name', () => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  expect(screen.getByDisplayValue('Recent')).toBe(sort)
  expect(screen.getAllByRole('link')[0].textContent).toContain('Hub')
  fireEvent.change(sort, { target: { value: 'name' } })
  expect(screen.getByDisplayValue('Alphabetical')).toBe(sort)
  expect(screen.getAllByRole('link')[0].textContent).toContain('Bearing')
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(screen.getAllByRole('link')[0].textContent).toContain('Hub')
})

it.each([
  ['Create Project', 'Create project'],
  ['Import Project', 'Import project'],
  ['Duplicate Project', 'Duplicate project'],
])('opens the Libraries command for %s during search', (label, name) => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Search projects' }))
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(send).toHaveBeenLastCalledWith({
    type: 'Find and select command',
    data: { groupId: 'projects', name },
  })
})

it('shows submission and update dates in order for each job', () => {
  render(<Manufacturing />)
  const rows = screen.getAllByRole('listitem')
  for (const row of rows) {
    expect(
      within(row)
        .getAllByRole('term')
        .map((term) => term.textContent)
    ).toEqual(['Date Submitted', 'Last Updated'])
  }
  expect(rows[0]).toHaveTextContent('Fan housing')
  expect(
    within(rows[0])
      .getAllByRole('time')
      .map((time) => time.getAttribute('datetime'))
  ).toEqual(['2026-12-10', '2026-12-17'])
})

it('sorts jobs by update date, name and numeric job number in either direction', () => {
  render(<Manufacturing />)
  const first = () => screen.getAllByRole('listitem')[0].textContent
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  expect(first()).toContain('Fan housing')
  fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }))
  expect(first()).toContain('Bearing mount')
  fireEvent.change(sort, { target: { value: 'name' } })
  expect(first()).toContain('Bearing mount')
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(first()).toContain('Slotted bracket')
  fireEvent.change(sort, { target: { value: 'job' } })
  expect(first()).toContain('#1048')
  fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }))
  expect(first()).toContain('#1039')
})
