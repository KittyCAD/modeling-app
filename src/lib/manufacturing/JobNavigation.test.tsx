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
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { entryFor } from '@src/lib/navigation/entry'
import { selectionEntry } from '@src/lib/navigation/selection'
import { initialEntry, publicPath, visitFor } from '@src/lib/navigation/visit'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import { testAddresses } from '@src/test-setup/scopeAddresses'
import type { Load } from '@src/lib/navigation/navigation'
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
    entryKey?: string
    workspace: { id: string }
    arrangement?: unknown
  }>(),
  items: signal<
    {
      id: string
      scope: 'global' | 'project'
      href: string
      resource?: { kind: string; id: string }
      opening?: { project: ReturnType<typeof signal<object>> }
    }[]
  >([]),
  requestArea: (href: string, areaId: string) => ({
    href,
    areaId,
    requestId: 'request',
  }),
}

const navigate = vi.fn()
const router = createNavigationService()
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
        if (service === routerService) return { ...router, navigate }
      },
      get: () => [],
      observe: () => signal(new Map()),
      required: (service: unknown) => {
        if (service === workspaceTabsService) return tabStore
        if (service === factoryService) return factory
        if (service === routerService) return { ...router, navigate }
        throw new Error('Unexpected service')
      },
    },
  }),
}))
afterEach(() => {
  cleanup()
  factory.peek().view.close()
  factory.peek().view.receipts.setAccount()
  jobs.value = []
  projects.value = []
  detail.mockReset()
  startRevision.mockReset()
  tabStore.items.value = []
  tabStore.selection.value = undefined
  factory.peek().account.draft.value = {}
  navigate.mockReset()
  openGlobal.mockReset()
  router.commit(entryFor('/home', selectionEntry(router.selection.peek())))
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

it.each(['', '?workspace=manufacture'])(
  'opens the job independently of the linked project from %s',
  (search) => {
    const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
    const projectId = '75869391-7e44-41a5-9064-16cfb0d6147a'
    projects.value = [{ id: projectId, title: 'Assembly' }]
    jobs.value = [
      { id, projectId, title: 'Plate', status: 'New', partCount: 2 },
    ]
    render(
      <TestNavigation initialEntries={['/home' + search]}>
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

it.each([
  ['quote', 'one', 2],
  ['revision', 'two', 6],
])(
  'restores the %s receipt on its project tab after reload',
  async (submission, version, quantity) => {
    const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
    const projectId = '75869391-7e44-41a5-9064-16cfb0d6147a'
    const pathname = '/project/' + projectId
    const href = pathname + '?file=main.kcl&workspace=manufacture'
    const arrangement = { get: () => area('manufacturing', 'global') }
    tabStore.items.value = [
      {
        id: 'selected',
        href,
        scope: 'project',
        opening: { project: signal({}) },
      },
    ]
    function connect() {
      tabStore.selection.value = {
        tabId: 'selected',
        entryKey: router.selection.peek().key,
        workspace: { id: 'manufacture' },
        arrangement,
      }
    }
    await router.navigate(href)
    connect()
    const { account, view } = factory.peek()
    view.receipts.setAccount('account')
    const fields = [view.receipts.persistence]
    account.draft.value = {
      receipt: {
        id,
        kind: 'submitted',
        status: 'new',
        current_version_id: version,
      },
      ...(submission === 'revision' && { jobId: id, jobVersionId: 'one' }),
    }
    view.open('selected', 'manufacturing')
    detail.mockResolvedValue({
      job: { id, status: 'new', current_version_id: version },
      project_id: projectId,
      current_version: {
        id: version,
        submitted_inputs: {
          parts: [{ path: 'saved.kcl', project_version_id: 'v1', quantity }],
        },
      },
    })
    const ui = (
      <TestNavigation>
        <Manufacturing placement={{ id: 'manufacturing', arrangement }} />
      </TestNavigation>
    )
    const receipt = render(ui)
    const savedQuantity = () =>
      screen.findByText(String(quantity), { selector: 'dd' })
    expect(await savedQuantity()).toBeVisible()
    expect(navigate).not.toHaveBeenCalled()
    const visit = visitFor(selectionEntry(router.selection.peek()), fields)
    const url = new URL(publicPath(visit), 'https://app.zoo.dev')
    expect(url.pathname).toBe(pathname)
    expect(url.searchParams.get('file')).toBe('main.kcl')

    receipt.unmount()
    view.close()
    view.receipts.setAccount()
    view.receipts.setAccount('account')
    account.draft.value = {}
    detail.mockClear()
    router.commit(initialEntry(url, visit, fields))
    connect()
    render(ui)
    expect(await savedQuantity()).toBeVisible()
    expect(detail).toHaveBeenCalledExactlyOnceWith(id, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: 'All jobs' }))
    expect(await screen.findByText('Submit a New Job')).toBeVisible()
    expect(
      visitFor(selectionEntry(router.selection.peek()), fields).entryFields
    ).toEqual([])
  }
)

it.each(['home', 'home:another'])(
  'publishes the receipt without interrupting an explicit job selection in %s',
  async (tabId) => {
    const { receipts } = factory.peek().view
    receipts.setAccount('account')
    const pending = Promise.withResolvers<undefined>()
    const load = vi
      .fn<Load>()
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(pending.promise)
    window.history.replaceState(null, '', '/?workspace=manufacture')
    const boundary = createBrowserBoundary(
      [{ path: '/home', loader: load }],
      window,
      false,
      signal([receipts.persistence]),
      testAddresses,
      signal([])
    )
    const stop = boundary.start(router, () => undefined)
    try {
      await vi.waitFor(() =>
        expect(window.history.state?.workspace).toBe('manufacture')
      )
      const entry = selectionEntry(router.selection.peek())
      const job = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
      const next = router.navigate('/home?workspace=manufacture&job=' + job, {
        state: { workspaceTabId: tabId },
      })
      const submittedJob = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
      receipts.set(entry, 'manufacturing', submittedJob)
      expect(window.location.search).toContain('receipt=')
      const receipt = initialEntry(
        new URL(window.location.href),
        window.history.state,
        [receipts.persistence]
      )
      expect(load.mock.calls[1][0].signal.aborted).toBe(false)
      pending.resolve(undefined)
      await next
      expect(load).toHaveBeenCalledTimes(2)
      expect(window.history.state?.tabId).toBe(tabId)
      expect(window.location.search).toBe('?job=' + job)
      const restored = createJobView().receipts
      expect(restored.persistence.publish(receipt)?.value).toBe(
        'manufacturing=' + submittedJob
      )
      expect(restored.job(receipt, 'manufacturing')).toBeUndefined()
      restored.setAccount('account')
      expect(restored.job(receipt, 'manufacturing')).toBe(submittedJob)
      restored.setAccount('other account')
      expect(restored.persistence.publish(receipt)).toBeUndefined()
      expect(restored.job(receipt, 'manufacturing')).toBeUndefined()
    } finally {
      pending.resolve(undefined)
      stop()
      window.history.replaceState(null, '', '/')
    }
  }
)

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
