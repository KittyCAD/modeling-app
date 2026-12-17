import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
    modified: Date.parse('2026-12-15'),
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
  expect(within(hub).getByRole('term')).toHaveTextContent('Last Edited')
  expect(within(hub).getByRole('time')).toHaveAttribute(
    'datetime',
    new Date(entries[1].modified).toISOString()
  )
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
  fireEvent.change(within(first).getByRole('searchbox'), {
    target: { value: 'Hub' },
  })
  fireEvent.click(within(first).getByText('Show empty state'))
  expect(
    within(first).getByRole('heading', { name: 'Start designing with CAD.' })
  ).toBeTruthy()
  expect(within(first).queryByRole('combobox')).toBeNull()
  expect(within(first).queryByRole('searchbox')).toBeNull()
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

it('filters recent chats by title and preview within each Area', async () => {
  const user = userEvent.setup()
  render(
    <>
      <RecentChats />
      <RecentChats />
    </>
  )
  const [first, second] = screen.getAllByRole('region', {
    name: 'Recent Chats',
  })
  const history = within(first)
  const search = history.getByRole('searchbox', { name: 'Search recent chats' })
  expect(history.getByRole('button', { name: 'New chat' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await user.type(search, ' GEAR ')
  expect(history.getAllByRole('listitem')).toHaveLength(1)
  expect(history.getByText('Drive Gear')).toBeVisible()
  await user.clear(search)
  await user.type(search, 'removable')
  expect(history.getAllByRole('listitem')).toHaveLength(1)
  expect(history.getByText('Hinge')).toBeVisible()
  await user.type(search, 'x')
  expect(history.getByRole('status')).toHaveTextContent('No matching chats')
  expect(within(second).getAllByRole('listitem')).toHaveLength(6)
  await user.clear(search)
  expect(history.getAllByRole('listitem')).toHaveLength(6)
})

it('defaults each Zookeeper prompt to Thoughtful and keeps its mode local', async () => {
  const user = userEvent.setup()
  render(
    <>
      <Composer />
      <Composer />
    </>
  )
  const [first, second] = screen.getAllByRole('combobox', {
    name: 'Zookeeper mode',
  })
  await user.click(first)
  expect(
    within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent)
  ).toEqual(['Standard', 'Thoughtful', 'Pro', 'Ultra', 'Auto'])
  expect(first).toHaveValue('Thoughtful')
  await user.click(screen.getByRole('option', { name: 'Ultra' }))
  expect(first).toHaveValue('Ultra')
  expect(second).toHaveValue('Thoughtful')
})

it('offers a new project first and keeps the project choice local to each prompt', async () => {
  const user = userEvent.setup()
  render(
    <>
      <Composer />
      <Composer />
    </>
  )
  const [first, second] = screen.getAllByRole('combobox', {
    name: 'Zookeeper project',
  })
  await user.click(first)
  expect(
    within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent)
  ).toEqual(['+ New Project', 'Bearing', 'Hub'])
  expect(first).toHaveDisplayValue('+ New Project')
  await user.keyboard('hub{Enter}')
  expect(first).toHaveDisplayValue('Hub')
  expect(second).toHaveDisplayValue('+ New Project')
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
  for (const button of screen.getAllByRole('button', {
    name: /^(Attach a file|Voice input|Send message)$/,
  })) {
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
    const input = screen.getByRole('searchbox', {
      name: 'Search projects',
    })
    input.focus()
    fireEvent.change(input, { target: { value: ' bEaR ' } })
    expect(screen.getByRole('link').textContent).toContain('Bearing')
    fireEvent.change(input, { target: { value: 'missing' } })
    expect(screen.getByText('No matching projects')).toBeTruthy()
    fireEvent.change(input, { target: { value: 'plate' } })
    expect(screen.getAllByRole('link')).toHaveLength(11)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
    expect(screen.getAllByRole('link')).toHaveLength(13)
  } finally {
    entries.splice(-extra.length)
  }
})

it('filters Design projects by displayed dates, file counts, locations and sync status', () => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const search = screen.getByRole('searchbox', { name: 'Search projects' })
  const [hub] = screen.getAllByRole('link')
  const edited = within(hub).getByRole('time').textContent
  for (const [value, name] of [
    [edited, 'Hub'],
    [`Last Edited ${edited}`, 'Hub'],
    ['3 files', 'Hub'],
    ['  cLoUd  ', 'Hub'],
    ['1 file', 'Bearing'],
    ['local', 'Bearing'],
    ['Synced', 'Bearing'],
  ]) {
    fireEvent.change(search, { target: { value } })
    expect(screen.getByRole('link')).toHaveTextContent(name)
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
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hub' } })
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
    ).toEqual(['Submitted', 'Last Updated'])
  }
  expect(rows[0]).toHaveTextContent('Fan housing')
  expect(
    within(rows[0])
      .getAllByRole('time')
      .map((time) => time.getAttribute('datetime'))
  ).toEqual(['2026-12-10', '2026-12-17'])
})

it('filters jobs by every visible field and keeps the current sort when cleared', () => {
  render(<Manufacturing />)
  const search = screen.getByRole('searchbox', {
    name: 'Search manufacturing jobs',
  })
  const fan = screen.getAllByRole('listitem')[0]
  const [submitted, updated] = within(fan).getAllByRole('time')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'job' } })
  const filter = (value: string) =>
    fireEvent.change(search, { target: { value } })
  for (const query of [
    '  FAN  ',
    '1045',
    'Job #1045',
    'in PRODUCTION',
    submitted.textContent,
    updated.textContent,
  ]) {
    filter(query)
    expect(screen.getByRole('listitem')).toHaveTextContent('Fan housing')
  }
  filter('missing')
  expect(screen.getByRole('status')).toHaveTextContent('No matching jobs')
  expect(screen.queryByRole('listitem')).toBeNull()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(search).toHaveValue('')
  const rows = screen.getAllByRole('listitem')
  expect(rows).toHaveLength(3)
  expect(rows[0]).toHaveTextContent('#1048')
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
