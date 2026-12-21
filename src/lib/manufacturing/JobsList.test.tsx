import { Manufacturing } from '@src/lib/manufacturing/JobsList'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

const openManufacture = vi.fn()

vi.mock('@src/lib/manufacturing/openWorkspace', () => ({
  useOpenManufacture: () => openManufacture,
}))

afterEach(() => {
  cleanup()
  openManufacture.mockClear()
})

it('switches the job preview for one copy at a time', () => {
  render(
    <>
      <Manufacturing debug />
      <Manufacturing debug />
    </>
  )
  fireEvent.click(screen.getAllByText('Show sample jobs')[1])
  const [empty, populated] = screen.getAllByRole('region')
  expect(
    within(empty).getByText('Get a quote for CNC machining.')
  ).toBeVisible()
  expect(
    within(empty)
      .getAllByRole('button')
      .map((b) => b.textContent)
  ).toEqual(['Submit a New Job', 'Manufacturing Workspace'])
  expect(within(populated).getByText('In production')).toBeTruthy()
  fireEvent.click(screen.getByText('Show sample jobs'))
  expect(screen.getAllByText('In production')).toHaveLength(2)
  fireEvent.click(screen.getAllByText('Show empty state')[0])
  expect(within(empty).queryByRole('listitem')).toBeNull()
  expect(within(populated).getByText('In production')).toBeTruthy()
})

it('keeps loading and error notices until an empty job list is confirmed', () => {
  const list = render(<Manufacturing notice="Loading jobs" />)
  expect(screen.getByRole('heading')).toHaveTextContent('Loading jobs')
  list.rerender(<Manufacturing notice="Could not load jobs" />)
  expect(screen.getByRole('heading')).toHaveTextContent('Could not load jobs')
  list.rerender(<Manufacturing />)
  expect(screen.getByRole('heading')).toHaveTextContent(
    'Get a quote for CNC machining.'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
  expect(openManufacture).toHaveBeenCalledExactlyOnceWith({ action: 'new-job' })
})

it('opens a new Manufacturing workspace from either job state', () => {
  render(<Manufacturing debug />)
  const openWorkspace = () =>
    fireEvent.click(
      screen.getByRole('button', { name: 'Manufacturing Workspace' })
    )
  openWorkspace()
  fireEvent.click(screen.getByText('Show sample jobs'))
  openWorkspace()
  expect(openManufacture.mock.calls).toEqual([[], []])
})

const job = {
  id: '26ff3cf1-6ba5-4794-a7b6-6b0780f076de',
  title: 'Clamp plate',
  status: 'Quoting',
  tone: 'pending',
} as const

function expandJob() {
  fireEvent.click(screen.getByRole('button', { name: /Clamp plate/ }))
}

it('opens real jobs and new quotes from the dashboard', () => {
  render(
    <Manufacturing
      debug
      history={{
        jobs: [job],
        refresh: null,
        footer: null,
        project: () => null,
      }}
    />
  )
  expect(screen.queryByText('Fan housing')).toBeNull()
  expect(screen.getByRole('button', { name: 'Clamp plate' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Manufacturing Workspace' })
  ).toHaveTextContent(/^Workspace$/)
  expect(
    screen.getByRole('button', { name: 'Submit a New Job' })
  ).toHaveTextContent(/^New Job$/)
  expect(screen.queryByRole('time')).toBeNull()
  for (const value of ['Clamp', job.id, 'Job #' + job.id, 'Job ' + job.id]) {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
    expect(screen.getByRole('button', { name: 'Clamp plate' })).toBeVisible()
  }
  expandJob()
  fireEvent.click(screen.getByRole('button', { name: 'View Job Details' }))
  expect(openManufacture).toHaveBeenLastCalledWith({ job: job.id })
  fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
  expect(openManufacture).toHaveBeenLastCalledWith({ action: 'new-job' })
})

it('points to older pages when a search misses in the loaded jobs', () => {
  render(
    <Manufacturing
      inWorkspace
      history={{
        jobs: [job],
        hasMore: true,
        refresh: null,
        footer: null,
        project: () => null,
      }}
    />
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'missing-job' },
  })
  expect(screen.getByText(/Select Load more/)).toBeVisible()
})

it('combines matching local days and retains both search labels', () => {
  render(
    <Manufacturing
      history={{
        jobs: [
          {
            ...job,
            createdAt: new Date(2026, 11, 19, 1).toISOString(),
            updatedAt: new Date(2026, 11, 19, 23).toISOString(),
          },
        ],
        refresh: null,
        footer: null,
        project: () => null,
      }}
    />
  )
  const date = screen.getByRole('time')
  expect(date).toHaveTextContent(
    new Date(2026, 11, 19).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  )
  expect(screen.getByRole('term')).toHaveTextContent('Submitted and updated')
  for (const label of ['Submitted', 'Last Updated', 'Submitted and updated']) {
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: label + ' ' + date.textContent },
    })
    expect(screen.getByText('Clamp plate')).toBeVisible()
  }
})

it('shows only the available date when the other timestamp is invalid', () => {
  render(
    <Manufacturing
      history={{
        jobs: [{ ...job, createdAt: 'invalid', updatedAt: '2026-12-20' }],
        refresh: null,
        footer: null,
        project: () => null,
      }}
    />
  )
  expect(screen.getByRole('term')).toHaveTextContent(/^Updated$/)
  expect(screen.getByRole('time')).toHaveAttribute(
    'datetime',
    '2026-12-20T00:00:00.000Z'
  )
})

it('keeps live job actions separate from previews', () => {
  const select = vi.fn()
  const refresh = vi.fn()
  render(
    <Manufacturing
      debug
      history={{
        jobs: [{ ...job, createdAt: '2026-12-19', updatedAt: '2026-12-19' }],
        viewJob: select,
        project: () => <a href="/project/clamp">Open project</a>,
        refresh: (
          <button type="button" onClick={refresh}>
            Refresh jobs
          </button>
        ),
        footer: <a href="https://zoo.dev/manufacturing/portal">Archived</a>,
      }}
    />
  )
  const refreshButton = () =>
    screen.queryByRole('button', { name: 'Refresh jobs' })
  const archived = () => screen.queryByRole('link', { name: 'Archived' })
  expect(screen.queryByText('Zoo Manufacturing')).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Submit a New Job' })
  ).toHaveTextContent('New Job')
  expect(
    screen.getByRole('button', { name: 'Manufacturing Workspace' })
  ).toHaveTextContent(/^Workspace$/)
  expect(screen.getByRole('time')).toHaveAttribute(
    'datetime',
    '2026-12-19T00:00:00.000Z'
  )
  expect(screen.getByText('Submitted and updated')).toBeVisible()
  expandJob()
  expect(screen.getByRole('link', { name: 'Open project' })).toBeVisible()
  expect(archived()).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'View Job Details' }))
  expect(select).toHaveBeenCalledExactlyOnceWith(job.id)
  expect(openManufacture).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh jobs' }))
  expect(refresh).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Show sample jobs' }))
  expect(refreshButton()).toBeNull()
  expect(archived()).toBeNull()
  expect(screen.queryByText(job.title)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show empty state' }))
  expect(screen.getByText('Get a quote for CNC machining.')).toBeVisible()
  expect(archived()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show my jobs' }))
  expect(screen.getByText(job.title)).toBeVisible()
  expect(refreshButton()).toBeVisible()
  expect(archived()).toBeVisible()
})

it('expands one sample job at a time and clears the selection on search', async () => {
  const user = userEvent.setup()
  render(<Manufacturing debug />)
  fireEvent.click(screen.getByText('Show sample jobs'))
  const fan = screen.getByRole('button', { name: /Job #1045 Fan housing/ })
  const bracket = screen.getByRole('button', { name: /Slotted bracket/ })
  const details = () =>
    screen.queryByRole('button', { name: 'View Job Details' })
  expect(details()).toBeNull()
  await user.click(fan)
  expect(fan).toHaveAttribute('aria-expanded', 'true')
  expect(details()).toHaveAttribute('aria-disabled', 'true')
  await user.click(bracket)
  expect(fan).toHaveAttribute('aria-expanded', 'false')
  expect(bracket).toHaveAttribute('aria-expanded', 'true')
  expect(details()).toBeVisible()
  await user.keyboard('{Enter}')
  expect(details()).toBeNull()
  await user.keyboard(' ')
  expect(details()).toBeVisible()
  await user.type(screen.getByRole('searchbox'), 'bracket')
  expect(details()).toBeNull()
  expect(bracket).toHaveAttribute('aria-expanded', 'false')
})

it('shows submission and update dates in order for each job', () => {
  render(<Manufacturing debug />)
  fireEvent.click(screen.getByText('Show sample jobs'))
  const rows = screen.getAllByRole('listitem')
  for (const row of rows) {
    expect(
      within(row)
        .getAllByRole('term')
        .map((term) => term.textContent)
    ).toEqual(['Submitted', 'Updated'])
  }
  expect(rows[0]).toHaveTextContent('Fan housing')
  expect(
    within(rows[0])
      .getAllByRole('time')
      .map((time) => time.getAttribute('datetime'))
  ).toEqual([
    new Date(2026, 11, 10).toISOString(),
    new Date(2026, 11, 17).toISOString(),
  ])
})

it('filters jobs by every visible field and keeps the current sort when cleared', () => {
  render(<Manufacturing debug />)
  fireEvent.click(screen.getByText('Show sample jobs'))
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
  render(<Manufacturing debug />)
  fireEvent.click(screen.getByText('Show sample jobs'))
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

it('hides preview controls and redundant navigation in Manufacture', () => {
  render(<Manufacturing inWorkspace />)
  expect(screen.queryByText('Show sample jobs')).toBeNull()
  expect(screen.queryByText('Manufacturing Workspace')).toBeNull()
  expect(screen.getByText('Submit a New Job')).toBeTruthy()
})
