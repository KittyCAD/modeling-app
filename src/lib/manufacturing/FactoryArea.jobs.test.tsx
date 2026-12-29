import { selectionEntry } from '@src/lib/navigation/selection'
import {
  projectQuote,
  listCloudProjects,
  registry,
  jobExtensions,
  ConnectedJobs,
  manufacturingList,
  cloudPart,
  clickButton,
  seedDraft,
  testProjects,
  testCloud,
  cloudProjectId,
  jobId,
  job,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { contribute, provide } from 'plankton'
import { expect, it, vi } from 'vitest'
import { testNavigation, TestView } from '@src/test-setup/navigation'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { projectSessionService } from '@src/lib/projectSession/next/contract'

import { selectedTab } from '@src/lib/workspaces/tabs'
import { apiProjectLibraries } from '@src/lib/cloudProjects/apiProjectLibraries'
import { projectLibraryTypesFacet } from '@src/lib/projectLibraries/registry/contract'

import {
  factoryService,
  createJobView,
} from '@src/lib/manufacturing/registry/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'

it('restores job identity across history without fetching invalid IDs or discarding a draft', async () => {
  const account = await projectQuote(undefined, undefined, jobExtensions)
  const draft = { parts: [cloudPart('another.kcl')] }
  seedDraft(account, draft)
  const detail = vi
    .spyOn(account, 'detail')
    .mockResolvedValue({ job, is_expedited: false })
  const tabs = registry.required(workspaceTabsService)
  const router = testNavigation(
    [
      {
        path: '*',
        element: (
          <>
            <ConnectedJobs />
          </>
        ),
      },
    ],
    { initialEntries: ['/home?job=' + jobId] }
  )
  render(
    <TestView service={registry.required(routerService)} router={router} />
  )
  await screen.findByText('In production')
  expect(tabs.selection.peek()?.workspace.id).toBe('manufacture')
  const id = tabs.activeId.peek()
  expect(selectedTab(tabs)).toMatchObject({
    id,
    label: 'Job c2965d7f',
    resource: { id: jobId },
  })
  clickButton('All jobs')
  await screen.findByRole('button', { name: 'Refresh jobs' })
  expect(router.entry.search).toBe('?workspace=manufacture')
  expect(selectedTab(tabs)).toMatchObject({ id, label: 'Manufacture' })
  await act(() => router.navigate(-1))
  await screen.findByText('In production')
  expect(selectedTab(tabs)?.id).toBe(id)
  await act(() => router.navigate(1))
  await screen.findByRole('button', { name: 'Refresh jobs' })
  await act(() => router.navigate('/home?workspace=manufacture&job=bad'))
  expect(screen.getByRole('alert')).toHaveTextContent(
    'This job link is invalid'
  )
  expect(detail).toHaveBeenCalledTimes(2)
  expect(account.draft.peek()).toBe(draft)
})

it('pages through org jobs, keeps the list on refresh failure and loads only the selected job', async () => {
  const account = createFactoryAccount('test', true, 'Workshop')
  await registry.configure([
    ...jobExtensions,
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, createNavigationService()),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ items: [job], next_page: 'next-token' })
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [job, { ...job, id: 'archived-id', status: 'archived' }],
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        job,
        current_version: {
          file_names: ['bracket.step'],
          specs: {
            quantity: 5,
            material: 'Aluminum',
            finish: 'Anodized',
            other: 'irrelevant',
          },
        },
        quote: { expires_at: '2026-03-20T12:00:00Z' },
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  await account.refresh()
  render(manufacturingList())
  expect(screen.getByText('Workshop')).toBeVisible()
  expect(screen.getByText('In production')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  const search = screen.getByRole('searchbox', {
    name: 'Search manufacturing jobs',
  })
  fireEvent.change(search, { target: { value: 'Archived' } })
  expect(screen.getByText('No matching jobs')).toBeVisible()
  clickButton('Load more')
  expect(await screen.findByText('Archived')).toBeVisible()
  expect(screen.queryByText('Job c2965d7f')).toBeNull()
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getAllByText('Job c2965d7f')).toHaveLength(1)
  expect(account.history.value.map((item) => item.id)).toEqual([
    jobId,
    'archived-id',
  ])
  expect(String(request.mock.calls[1][0])).toContain('page_token=next-token')
  clickButton(/Job c2965d7f/)
  expect(request).toHaveBeenCalledTimes(2)
  clickButton('View Job Details')
  expect(await screen.findByText('bracket.step')).toBeVisible()
  expect(screen.getByText('Aluminum')).toBeVisible()
  expect(screen.getByText('Quote expires')).toBeVisible()
  expect(screen.queryByText('irrelevant')).toBeNull()
  expect(String(request.mock.calls[2][0])).toContain(
    '/org/factory/jobs/' + jobId
  )
  clickButton('All jobs')
  expect(
    screen.getByRole('searchbox', { name: 'Search manufacturing jobs' })
  ).toBeVisible()
  expect(screen.getByText('Archived')).toBeVisible()
  clickButton('Refresh jobs')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load jobs'
  )
  expect(screen.getByText('Job c2965d7f')).toBeVisible()
  clickButton('Refresh jobs')
  expect(
    await screen.findByText('Get a quote for CNC machining.')
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'View Zoo Manufacturing jobs' })
  ).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(
    request.mock.calls.every(
      ([, init]) => !init?.method || init.method === 'GET'
    )
  ).toBe(true)
  account.dispose()
})

it('opens a linked personal job even if it is not on the first page, and can retry a failed detail', async () => {
  const account = createFactoryAccount('test', false, 'Personal account')
  const router = createNavigationService()
  router.commit({
    ...selectionEntry(router.selection.peek()),
    search: '?workspace=manufacture&job=' + jobId,
  })
  await registry.configure([
    ...jobExtensions,
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, router),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ job }))
  vi.stubGlobal('fetch', request)
  render(manufacturingList(jobId))
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('In production')).toBeVisible()
  expect(String(request.mock.calls[0][0])).toContain(
    '/user/factory/jobs/' + jobId
  )
  expect(
    screen.getByRole('link', { name: 'View job in Zoo Manufacturing' })
  ).toHaveAttribute(
    'href',
    expect.stringContaining('/account/manufacturing?job=' + jobId)
  )
  account.dispose()
})

it('opens the linked Studio project in a new Manufacture tab without losing the draft or fetching each job', async () => {
  const account = createFactoryAccount('test', true, 'Workshop')
  const id = cloudProjectId
  const studio = {
    ...job,
    project_id: id,
    current_version_id: 'factory-revision',
    part_count: 2,
  }
  const project = {
    id,
    title: 'Pocket Plate',
    library_id: 'shared',
    revision: 'v8',
  }
  const cloud = testCloud()
  listCloudProjects.mockResolvedValue([project])
  await cloud.listProjects()
  const draft = { delivery: { recipient: 'Person' } }
  seedDraft(account, draft)
  const projects = testProjects()
  await registry.configure([
    ...jobExtensions,
    provide(projectSessionService, projects),
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, createNavigationService()),
    provide(cloudStorageService, cloud),
    contribute(projectLibraryTypesFacet, () => ({
      type: 'cloud' as const,
      title: 'Zoo Cloud',
      libraries: apiProjectLibraries([
        { id: 'shared', name: 'Shared Projects', org_id: 'org', source: 'zds' },
      ]),
    })),
  ])
  const part = { material: 'Steel', finish: 'Plain', quantity: 1 }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        items: [
          studio,
          { ...job, id: 'uploaded', part_count: 1 },
          { ...job, id: 'invalid', project_id: '../bad' },
        ],
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        job: studio,
        project_id: id,
        current_version: {
          id: studio.current_version_id,
          submitted_inputs: {
            parts: [
              { ...part, path: 'plate.kcl', project_version_id: 'savedA' },
              { ...part, path: 'pin.kcl', project_version_id: 'savedB' },
            ],
          },
        },
      })
    )
    .mockResolvedValueOnce(
      Response.json({ items: [{ ...studio, current_version_id: 'changed' }] })
    )
  vi.stubGlobal('fetch', request)
  await account.refresh()
  const router = testNavigation([{ path: '*', element: manufacturingList() }])
  render(<TestView router={router} />)
  for (const value of ['Pocket Plate', jobId, '']) {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
    expect(screen.getByRole('button', { name: 'Pocket Plate' })).toBeVisible()
  }
  const expand = () => clickButton('Pocket Plate')
  expand()
  const open = () => screen.getByRole('link', { name: 'Open project' })
  expect(screen.getByText('Pocket Plate')).toBeVisible()
  expect(screen.getByText('Shared Projects · 2 parts')).toBeVisible()
  expect(screen.getByText('Job ID: ' + jobId)).toBeVisible()
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(open())
  await vi.waitFor(() =>
    expect(router.entry).toMatchObject({
      pathname: '/project/' + id,
      search: '?workspace=manufacture',
      state: { newWorkspaceTab: true },
    })
  )
  expect(account.draft.peek()).toBe(draft)
  const route = registry.required(routerService)
  route.connect((href) => {
    const url = new URL(String(href), 'https://test.invalid')
    route.commit({
      ...selectionEntry(route.selection.peek()),
      pathname: url.pathname,
      search: url.search,
    })
  })
  clickButton('View Job Details')
  expect(selectionEntry(route.selection.peek())).toMatchObject({
    pathname: '/home',
    search: '?workspace=manufacture&job=' + jobId,
  })
  expect(await screen.findByText('savedA')).toBeVisible()
  expect(screen.getByText('savedB')).toBeVisible()
  expect(screen.getAllByText('Steel')).toHaveLength(2)
  expect(screen.getAllByText('Plain')).toHaveLength(2)
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  expect(screen.queryByText(/^Latest /)).toBeNull()
  expect(screen.queryByText('Updated')).toBeNull()
  expect(request).toHaveBeenCalledTimes(2)
  expect(open()).toHaveAttribute('href', '/project/' + id)
  clickButton('All jobs')
  expect(selectionEntry(route.selection.peek())).toMatchObject({
    pathname: '/home',
    search: '?workspace=manufacture',
  })
  expand()
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  listCloudProjects.mockResolvedValueOnce([{ ...project, revision: 'v9' }])
  await act(async () => {
    await cloud.listProjects()
  })
  expect(screen.queryByText('Latest v9')).toBeNull()
  listCloudProjects.mockResolvedValueOnce([])
  await act(async () => {
    await cloud.listProjects()
  })
  expect(screen.getByText('Project unavailable')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Job c2965d7f' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open project' })).toBeNull()
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  const refreshProjects = () => clickButton('Refresh cloud projects')
  listCloudProjects.mockRejectedValueOnce(new Error('Offline'))
  refreshProjects()
  expect(await screen.findByText('Could not load projects')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open project' })).toBeNull()
  refreshProjects()
  await screen.findByRole('link', { name: 'Open project' })
  await act(async () => {
    await account.refresh()
  })
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  expect(request).toHaveBeenCalledTimes(3)
  expect(
    screen.queryByRole('button', { name: 'Manufacturing Workspace' })
  ).toBeNull()
  expect(open()).toBeVisible()
  const opening = projects.openProject({
    contents: { name: project.title, path: '/Plate', children: [] },
    metadata: { title: project.title, readWriteAccess: true },
    storage: { type: 'cloud', projectId: id },
  })
  act(() => {
    registry
      .required(workspaceTabsService)
      .visitProject(
        { scope: 'project', project: { kind: 'cloud', id } },
        opening,
        projects.retain,
        'manufacture'
      )
  })
  expect(screen.getByText('Pocket Plate')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open project' })).toBeNull()
  account.dispose()
})
