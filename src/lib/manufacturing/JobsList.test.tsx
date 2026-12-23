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

const history = {
  jobs: [
    {
      id: '1048',
      createdAt: '2026-12-15',
      updatedAt: '2026-12-16',
      title: 'Slotted bracket',
      status: 'In review',
    },
    {
      id: '1045',
      createdAt: '2026-12-10',
      updatedAt: '2026-12-17',
      title: 'Fan housing',
      status: 'In production',
    },
    {
      id: '1039',
      createdAt: '2026-12-03',
      updatedAt: '2026-12-11',
      title: 'Bearing mount',
      status: 'Shipped',
    },
  ],
  project: () => null,
  refresh: null,
  footer: null,
} as const

it('keeps loading and error notices until an empty job list is confirmed', () => {
  const list = render(<Manufacturing notice="Loading jobs" />)
  expect(screen.getByRole('heading')).toHaveTextContent('Loading jobs')
  const submit = screen.getByRole('button', { name: 'Submit a New Job' })
  submit.focus()
  list.rerender(<Manufacturing notice="Could not load jobs" />)
  expect(screen.getByRole('heading')).toHaveTextContent('Could not load jobs')
  expect(submit).toHaveFocus()
  list.rerender(<Manufacturing />)
  expect(submit).toHaveFocus()
  expect(screen.getByRole('heading')).toHaveTextContent(
    'Get a quote for CNC machining.'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
  expect(openManufacture).toHaveBeenCalledExactlyOnceWith({ action: 'new-job' })
})

it('opens a new Manufacturing workspace from either job state', () => {
  const view = render(<Manufacturing />)
  const openWorkspace = () =>
    fireEvent.click(
      screen.getByRole('button', { name: 'Manufacturing Workspace' })
    )
  openWorkspace()
  view.rerender(<Manufacturing history={history} />)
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
  expect(screen.queryByText('Job ID: ' + job.id)).toBeNull()
  expandJob()
  expect(screen.getByText('Job ID: ' + job.id)).toBeVisible()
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

it('keeps both timestamps and search labels on matching local days', () => {
  render(
    <Manufacturing
      history={{
        jobs: [
          {
            ...job,
            createdAt: new Date(2026, 11, 19, 1, 42, 8).toISOString(),
            updatedAt: new Date(2026, 11, 19, 23).toISOString(),
          },
        ],
        refresh: null,
        footer: null,
        project: () => null,
      }}
    />
  )
  const [submitted, edited] = screen.getAllByRole('time')
  const format = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  })
  expect(submitted.textContent).toBe(
    format.format(new Date(2026, 11, 19, 1, 42, 8))
  )
  expect(edited.textContent).toBe(format.format(new Date(2026, 11, 19, 23)))
  expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual([
    'Submitted',
    'Last edited',
  ])
  for (const value of [
    'Submitted ' + submitted.textContent,
    'Last edited ' + edited.textContent,
  ]) {
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value },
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
  expect(screen.getByRole('term')).toHaveTextContent(/^Last edited$/)
  expect(screen.getByRole('time')).toHaveAttribute(
    'datetime',
    '2026-12-20T00:00:00.000Z'
  )
})

it('keeps refresh and archived jobs available alongside live job actions', () => {
  const select = vi.fn()
  const refresh = vi.fn()
  render(
    <Manufacturing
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
  expect(screen.getAllByRole('time')).toHaveLength(2)
  expect(screen.getByText('Last edited')).toBeVisible()
  expandJob()
  expect(screen.getByRole('link', { name: 'Open project' })).toBeVisible()
  expect(archived()).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'View Job Details' }))
  expect(select).toHaveBeenCalledExactlyOnceWith(job.id)
  expect(openManufacture).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh jobs' }))
  expect(refresh).toHaveBeenCalledTimes(1)

  expect(screen.getByText(job.title)).toBeVisible()
  expect(refreshButton()).toBeVisible()
  expect(archived()).toBeVisible()
})

it('expands one job at a time and clears the selection on search', async () => {
  const user = userEvent.setup()
  render(<Manufacturing history={history} />)
  const fan = screen.getByRole('button', { name: /Fan housing/ })
  const bracket = screen.getByRole('button', { name: /Slotted bracket/ })
  const details = () =>
    screen.queryByRole('button', { name: 'View Job Details' })
  expect(details()).toBeNull()
  await user.click(fan)
  expect(fan).toHaveAttribute('aria-expanded', 'true')
  expect(details()).toBeEnabled()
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
  render(<Manufacturing history={history} />)
  const rows = screen.getAllByRole('listitem')
  for (const row of rows) {
    expect(
      within(row)
        .getAllByRole('term')
        .map((term) => term.textContent)
    ).toEqual(['Submitted', 'Last edited'])
  }
  expect(rows[0]).toHaveTextContent('Fan housing')
  expect(
    within(rows[0])
      .getAllByRole('time')
      .map((time) => time.getAttribute('datetime'))
  ).toEqual(['2026-12-10T00:00:00.000Z', '2026-12-17T00:00:00.000Z'])
})

it('filters jobs by every visible field and keeps the current sort when cleared', () => {
  render(<Manufacturing history={history} />)
  const search = screen.getByRole('searchbox', {
    name: 'Search manufacturing jobs',
  })
  const fan = screen.getAllByRole('listitem')[0]
  const [submitted, updated] = within(fan).getAllByRole('time')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'name' } })
  const filter = (value: string) =>
    fireEvent.change(search, { target: { value } })
  for (const query of [
    '  FAN  ',
    '1045',
    'Job #1045',
    'Job ID: 1045',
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
  expect(rows[0]).toHaveTextContent('Bearing mount')
})

it('sorts jobs by update date and name in either direction', () => {
  render(<Manufacturing history={history} />)
  const first = () => screen.getAllByRole('listitem')[0].textContent
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  expect(first()).toContain('Fan housing')
  fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }))
  expect(first()).toContain('Bearing mount')
  fireEvent.change(sort, { target: { value: 'name' } })
  expect(first()).toContain('Bearing mount')
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(first()).toContain('Slotted bracket')
})

it('hides preview controls and redundant navigation in Manufacture', () => {
  render(<Manufacturing inWorkspace />)
  expect(screen.queryByText('Show sample jobs')).toBeNull()
  expect(screen.queryByText('Manufacturing Workspace')).toBeNull()
  expect(screen.getByText('Submit a New Job')).toBeTruthy()
})
