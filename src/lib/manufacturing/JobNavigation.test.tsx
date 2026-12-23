import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { Layout } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import {
  createJobView,
  factoryService,
} from '@src/lib/manufacturing/registry/contract'
import Manufacturing from '@src/lib/manufacturing/ManufacturingJobs'
import type { RecentJob } from '@src/lib/manufacturing/account'
const tabStore = {
  activeId: signal('tab'),
  selection: signal<{
    tabId: string
    workspace: { id: string }
    arrangement: { get: () => Layout }
  }>(),
  items: signal<{ id: string; scope: 'global'; href: string }[]>([]),
  requestArea: (href: string, areaId: string) => ({
    href,
    areaId,
    requestId: 'request',
  }),
}

const navigate = vi.fn()
const location = signal({ pathname: '/home', search: '', state: null })
const detail = vi.fn()
const startRevision = vi.fn()
const jobs = signal<RecentJob[]>([])
const projects = signal<{ id: string; title: string }[]>([])
const factory = signal({
  generation: 1,
  view: createJobView(),
  account: {
    history: jobs,
    detail,
    startRevision,
    rememberSubmission: vi.fn(),
    pending: signal(false),
    readingPart: signal(undefined),
    uncertain: signal(false),
    lifetime: new AbortController().signal,
    loading: signal(false),
    failed: signal(false),
    nextPage: signal(undefined),
    draft: signal({}),
    canReplace: () => true,
    discard: vi.fn(),
  },
})

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      optional: (service: unknown) => {
        if (service === factoryService) return factory
        if (service === cloudStorageService && projects.value.length)
          return { projects, projectListStatus: signal('loaded') }
        if (service === workspaceTabsService) return tabStore
        if (service === routerService) return { location, navigate }
      },
      get: () => [],
      observe: () => signal(new Map()),
      required: (service: unknown) => {
        if (service === workspaceTabsService) return tabStore
        if (service === factoryService) return factory
        if (service === routerService) return { navigate }
        throw new Error('Unexpected service')
      },
    },
  }),
}))
afterEach(() => {
  cleanup()
  factory.peek().view.close()
  jobs.value = []
  projects.value = []
  location.value = { pathname: '/home', search: '', state: null }
  detail.mockReset()
  startRevision.mockReset()
  tabStore.items.value = []
  tabStore.selection.value = undefined
  factory.peek().account.draft.value = {}
  navigate.mockReset()
})
it('opens a fresh tab for the explicit Manufacturing Workspace button', () => {
  render(<Manufacturing />)
  const openWorkspace = () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Manufacturing Workspace' })
    )
    expect(navigate).toHaveBeenLastCalledWith('/home?workspace=manufacture', {
      state: { workspaceTabId: expect.stringMatching(/^home:/) },
    })
    return navigate.mock.lastCall?.[1].state.workspaceTabId
  }
  const firstTab = openWorkspace()
  tabStore.items.value = [
    { id: firstTab, scope: 'global', href: '/home?workspace=manufacture' },
  ]
  expect(openWorkspace()).not.toBe(firstTab)
})

it('reveals jobs and new quotes in the existing Manufacturing tab', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  tabStore.items.value = [
    {
      id: 'home:existing',
      scope: 'global',
      href: '/home?workspace=manufacture&job=previous',
    },
  ]
  jobs.value = [
    {
      id,
      title: 'Clamp plate',
      status: 'Quoting',
      tone: 'pending',
    },
  ]
  render(<Manufacturing />)
  expect(screen.queryByText('Fan housing')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Clamp' },
  })
  fireEvent.click(screen.getByRole('button', { name: /Clamp plate/ }))
  fireEvent.click(screen.getByText('View Job Details'))
  expect(navigate).toHaveBeenLastCalledWith(
    '/home?workspace=manufacture&job=' + id,
    {
      state: {
        workspaceTabId: 'home:existing',
        revealArea: {
          href: '/home?workspace=manufacture&job=' + id,
          areaId: 'manufacturing',
          requestId: 'request',
        },
      },
    }
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
  })
  expect(factory.peek().view.target.peek()?.tabId).toBe('home:existing')
  expect(navigate).toHaveBeenLastCalledWith(
    '/home?workspace=manufacture&action=new-job',
    {
      state: {
        workspaceTabId: 'home:existing',
        revealArea: {
          href: '/home?workspace=manufacture&action=new-job',
          areaId: 'manufacturing',
          requestId: 'request',
        },
      },
    }
  )
})

it.each(['', '?workspace=manufacture'])(
  'opens a linked job with the project entrypoint from %s',
  (search) => {
    const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
    const projectId = '75869391-7e44-41a5-9064-16cfb0d6147a'
    location.value = { ...location.peek(), search }
    projects.value = [{ id: projectId, title: 'Assembly' }]
    jobs.value = [
      { id, projectId, title: 'Plate', status: 'New', partCount: 2 },
    ]
    render(
      <MemoryRouter>
        <Manufacturing />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Assembly' }))
    fireEvent.click(screen.getByText('View Job Details'))
    const href = '/project/' + projectId + '?workspace=manufacture&job=' + id
    expect(navigate).toHaveBeenCalledExactlyOnceWith(href, {
      state: {
        workspaceTabId: expect.stringMatching(/^project-tab:/),
        revealArea: { href, areaId: 'manufacturing', requestId: 'request' },
      },
    })
    expect(detail).not.toHaveBeenCalled()
  }
)

it('keeps job details available when only unrelated projects are accessible', () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  projects.value = [{ id: 'other', title: 'Other' }]
  jobs.value = [
    {
      id,
      projectId: '75869391-7e44-41a5-9064-16cfb0d6147a',
      title: 'Plate',
      status: 'New',
    },
  ]
  render(<Manufacturing />)
  fireEvent.click(screen.getByRole('button', { name: 'Plate' }))
  fireEvent.click(screen.getByText('View Job Details'))
  expect(navigate).toHaveBeenCalledWith(
    '/home?workspace=manufacture&job=' + id,
    expect.anything()
  )
})

it('opens the job in the URL, follows its revision, and links the next job', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const other = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
  const row = { id, title: 'Plate', status: 'New', jobVersionId: 'one' }
  jobs.value = [row, { ...row, id: other, title: 'Bracket' }]
  location.value = {
    ...location.peek(),
    search: '?workspace=manufacture&job=' + id,
  }
  navigate.mockImplementation((href: string) => {
    location.value = {
      ...location.peek(),
      search: new URL(href, 'https://test.invalid').search,
    }
  })
  detail.mockImplementation(async (jobId: string) => {
    const version = jobs.peek().find((job) => job.id === jobId)?.jobVersionId
    return {
      job: { id: jobId, current_version_id: version, status: 'new' },
      project_id: '75869391-7e44-41a5-9064-16cfb0d6147a',
      current_version: {
        id: version,
        submitted_inputs: {
          parts: [
            {
              path: 'pin.kcl',
              project_version_id: 'v1',
              quantity: version === 'one' ? 2 : 6,
            },
          ],
        },
      },
    }
  })
  render(
    <MemoryRouter>
      <Manufacturing />
    </MemoryRouter>
  )
  expect(await screen.findByText('2')).toBeVisible()
  act(() => {
    jobs.value = [{ ...row, jobVersionId: 'two' }, jobs.peek()[1]]
  })
  expect(await screen.findByText('6')).toBeVisible()
  fireEvent.click(screen.getByText('Revise job'))
  expect(startRevision).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ jobVersionId: 'two' })
  )
  expect(location.peek().search).toBe('?workspace=manufacture')
  fireEvent.click(screen.getByText('Bracket'))
  fireEvent.click(screen.getByText('View Job Details'))
  expect(location.peek().search).toBe('?workspace=manufacture&job=' + other)
  expect(await screen.findByText('2')).toBeVisible()
  fireEvent.click(screen.getByText('All jobs'))
  expect(location.peek().search).toBe('?workspace=manufacture')
})

it('keeps the URL job in the first visible pane and other selections local', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const other = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
  jobs.value = [{ id: other, title: 'Bracket', status: 'New' }]
  location.value = {
    ...location.peek(),
    search: '?workspace=manufacture&job=' + id,
  }
  detail.mockImplementation(async (jobId: string) => ({
    job: { id: jobId, status: 'new' },
  }))
  const arrangement = {
    get: (): Layout => ({
      kind: 'split',
      id: 'split',
      direction: 'horizontal',
      sizes: [20, 40, 40],
      children: [
        area('hidden', 'global', 'manufacturing', true),
        area('left', 'global', 'manufacturing'),
        area('right', 'global', 'manufacturing'),
      ],
    }),
  }
  render(
    <MemoryRouter>
      <section aria-label="Left">
        <Manufacturing placement={{ id: 'left', arrangement }} />
      </section>
      <section aria-label="Right">
        <Manufacturing placement={{ id: 'right', arrangement }} />
      </section>
    </MemoryRouter>
  )
  const left = within(screen.getByRole('region', { name: 'Left' }))
  const right = within(screen.getByRole('region', { name: 'Right' }))
  expect(await left.findByText('Job 26ff3cf1')).toBeVisible()
  expect(detail).toHaveBeenCalledOnce()
  fireEvent.click(right.getByText('Bracket'))
  fireEvent.click(right.getByText('View Job Details'))
  expect(await right.findByText('Job c2965d7f')).toBeVisible()
  fireEvent.click(right.getByText('All jobs'))
  expect(right.getByText('Bracket')).toBeVisible()
  expect(left.getByText('Job 26ff3cf1')).toBeVisible()
  expect(navigate).not.toHaveBeenCalled()
  fireEvent.click(left.getByText('All jobs'))
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    '/home?workspace=manufacture',
    { replace: true, state: null }
  )
})

it('clears the owned job URL when leaving a submitted job', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const arrangement = { get: () => area('left', 'global', 'manufacturing') }
  tabStore.selection.value = {
    tabId: 'tab',
    workspace: { id: 'manufacture' },
    arrangement,
  }
  location.value = {
    ...location.peek(),
    pathname: '/project/bracket',
    search: '?workspace=manufacture&job=' + id,
  }
  const { account, view } = factory.peek()
  account.draft.value = { receipt: { id, kind: 'submitted', status: 'new' } }
  view.open('tab', 'left')
  detail.mockResolvedValue({ job: { id, status: 'new' } })
  render(<Manufacturing placement={{ id: 'left', arrangement }} />)
  await screen.findByText('Job 26ff3cf1')
  fireEvent.click(screen.getByText('All jobs'))
  expect(view.target.peek()).toBeUndefined()
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    '/project/bracket?workspace=manufacture',
    { replace: true, state: null }
  )
})

it('shows notes for every submitted part and marks blank notes as None', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  location.value = {
    ...location.peek(),
    search: '?workspace=manufacture&job=' + id,
  }
  const description = '  Deburr edges.\nLeave faces as machined.  '
  detail.mockResolvedValue({
    job: { id, status: 'new', current_version_id: 'one' },
    project_id: '75869391-7e44-41a5-9064-16cfb0d6147a',
    current_version: {
      id: 'one',
      submitted_inputs: {
        parts: [undefined, '', ' \n\t', description].map((notes, index) => ({
          path: `part-${index}.kcl`,
          project_version_id: 'v1',
          quantity: 1,
          notes,
        })),
      },
    },
  })
  render(
    <MemoryRouter>
      <Manufacturing />
    </MemoryRouter>
  )
  const labels = await screen.findAllByText('Notes')
  expect(labels.map((label) => label.nextElementSibling?.textContent)).toEqual([
    'None',
    'None',
    'None',
    description,
  ])
})

it.each(['account', 'draft', 'view', 'navigation'])(
  'ignores a delayed form request after a newer %s change',
  async (change) => {
    const route = Promise.withResolvers<undefined>()
    navigate.mockReturnValueOnce(route.promise)
    const { account, view } = factory.peek()
    render(<Manufacturing />)
    fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
    expect(navigate).toHaveBeenCalledOnce()
    await act(async () => {
      if (change === 'account')
        factory.value = { ...factory.peek(), generation: 2 }
      if (change === 'draft') account.draft.value = {}
      if (change === 'view') view.open('other')
      if (change === 'navigation')
        fireEvent.click(
          screen.getByRole('button', { name: 'Manufacturing Workspace' })
        )
      route.resolve(undefined)
    })
    expect(view.target.peek()?.tabId).toBe(
      change === 'view' ? 'other' : undefined
    )
  }
)
