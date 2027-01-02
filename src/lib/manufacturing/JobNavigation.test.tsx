import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { TestNavigation } from '@src/test-setup/navigation'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { Layout } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import {
  createJobView,
  factoryService,
} from '@src/lib/manufacturing/registry/contract'
import Manufacturing from '@src/lib/manufacturing/ManufacturingJobs'
import type { RecentJob } from '@src/lib/manufacturing/account'

const openGlobal = vi.fn()
const tabStore = {
  openGlobal,
  activeId: signal('selected'),
  selection: signal<{
    tabId?: string
    workspace: { id: string }
    arrangement?: unknown
  }>(),
  items: signal<
    {
      id: string
      scope: 'global' | 'project'
      href: string
      resource?: { kind: string; id: string }
    }[]
  >([]),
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
  openGlobal.mockReset()
  tabStore.selection.value = undefined
})
function selectJob(id?: string, arrangement?: unknown) {
  tabStore.selection.value = { workspace: { id: 'manufacture' }, arrangement }
  tabStore.items.value = [
    {
      id: 'selected',
      scope: 'global',
      href: '/home',
      resource: id ? { kind: 'manufacturing.job', id } : undefined,
    },
  ]
}
function expectJob(id: string) {
  expect(openGlobal).toHaveBeenLastCalledWith(
    { kind: 'destination', workspace: 'manufacture' },
    'manufacturing',
    { job: id }
  )
}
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
  expectJob(id)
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
  const { view, account } = factory.peek()
  const draft = account.draft.peek()
  fireEvent.click(screen.getByText('View Job Details'))
  expectJob(id)
  expect(view.target.peek()).toBeUndefined()
  expect(account.draft.peek()).toBe(draft)
})

it('keeps a quote in its project pane when job details open in a global tab', () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  tabStore.items.value = [
    { id: 'project', scope: 'project', href: '/project/plate' },
  ]
  jobs.value = [{ id, title: 'Plate', status: 'New' }]
  const { view } = factory.peek()
  view.open('project', 'left')
  const pending = view.beginNavigation()
  render(<Manufacturing />)
  fireEvent.click(screen.getByRole('button', { name: 'Plate' }))
  fireEvent.click(screen.getByText('View Job Details'))
  expectJob(id)
  expect(pending()).toBe(false)
  expect(view.target.peek()).toEqual({ tabId: 'project', placementId: 'left' })
})

it.each(['', '?workspace=manufacture'])(
  'opens the job independently of the linked project from %s',
  (search) => {
    const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
    const projectId = '75869391-7e44-41a5-9064-16cfb0d6147a'
    location.value = { ...location.peek(), search }
    projects.value = [{ id: projectId, title: 'Assembly' }]
    jobs.value = [
      { id, projectId, title: 'Plate', status: 'New', partCount: 2 },
    ]
    render(
      <TestNavigation>
        <Manufacturing />
      </TestNavigation>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Assembly' }))
    fireEvent.click(screen.getByText('View Job Details'))
    expectJob(id)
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
  expectJob(id)
})

it('opens the job in the URL, follows its revision, and links the next job', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const other = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
  const row = { id, title: 'Plate', status: 'New', jobVersionId: 'one' }
  jobs.value = [row, { ...row, id: other, title: 'Bracket' }]
  selectJob(id)
  openGlobal.mockImplementation((_target, _area, params) =>
    selectJob(params?.job)
  )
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
    <TestNavigation>
      <Manufacturing />
    </TestNavigation>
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
  expect(openGlobal).toHaveBeenLastCalledWith(
    expect.anything(),
    'manufacturing',
    undefined
  )
  fireEvent.click(screen.getByText('Bracket'))
  fireEvent.click(screen.getByText('View Job Details'))
  expectJob(other)
  expect(await screen.findByText('2')).toBeVisible()
  fireEvent.click(screen.getByText('All jobs'))
  expect(openGlobal).toHaveBeenLastCalledWith(
    expect.anything(),
    'manufacturing',
    undefined
  )
})

it('shows the selected job in the first visible pane and routes other job requests through tabs', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const other = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
  jobs.value = [{ id: other, title: 'Bracket', status: 'New' }]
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
  selectJob(id, arrangement)
  render(
    <TestNavigation>
      <section aria-label="Left">
        <Manufacturing placement={{ id: 'left', arrangement }} />
      </section>
      <section aria-label="Right">
        <Manufacturing placement={{ id: 'right', arrangement }} />
      </section>
    </TestNavigation>
  )
  const left = within(screen.getByRole('region', { name: 'Left' }))
  const right = within(screen.getByRole('region', { name: 'Right' }))
  expect(await left.findByText('Job 26ff3cf1')).toBeVisible()
  expect(detail).toHaveBeenCalledOnce()
  fireEvent.click(right.getByText('Bracket'))
  fireEvent.click(right.getByText('View Job Details'))
  expectJob(other)
  expect(left.getByText('Job 26ff3cf1')).toBeVisible()
})

it('leaves a submitted job on its project tab without navigating', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const arrangement = { get: () => area('left', 'global', 'manufacturing') }
  tabStore.selection.value = {
    tabId: 'tab',
    workspace: { id: 'manufacture' },
    arrangement,
  }
  const { account, view } = factory.peek()
  account.draft.value = { receipt: { id, kind: 'submitted', status: 'new' } }
  view.open('tab', 'left')
  detail.mockResolvedValue({ job: { id, status: 'new' } })
  render(
    <TestNavigation>
      <Manufacturing placement={{ id: 'left', arrangement }} />
    </TestNavigation>
  )
  await screen.findByText('Job 26ff3cf1')
  fireEvent.click(screen.getByText('All jobs'))
  expect(view.target.peek()).toBeUndefined()
  expect(navigate).not.toHaveBeenCalled()
})

it('shows notes for every submitted part and marks blank notes as None', async () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  selectJob(id)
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
    <TestNavigation>
      <Manufacturing />
    </TestNavigation>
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
