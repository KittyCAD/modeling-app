import '@src/lib/projectSession/next/testFeature'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { Client } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import homeProjects from '@src/registry/extensions/homeProjects'
import {
  homeProjectEntriesFacet,
  type HomeProjectEntryContribution,
} from '@src/registry/contracts/homeProjects'
import { RecentJobs } from '@src/lib/manufacturing/RecentJobs'
import { Projects } from '@src/lib/manufacturing/Browser'
import { GlobalFactoryArea } from '@src/lib/manufacturing/FactoryArea'
import manufacture from '@src/lib/manufacturing/registry'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  navigationFacet,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/kcClient', () => ({
  createKCClient: (token: string) =>
    new Client({
      token,
      baseUrl: 'https://test.invalid',
      fetch: globalThis.fetch,
    }),
}))

afterEach(async () => {
  cleanup()
  await registry?.dispose()
  vi.unstubAllGlobals()
})

it('installs removable Manufacture workspaces for Home and KCL without taking over other files', async () => {
  registry = new Registry()
  const extensions = slot([])
  await registry.configure([extensions])
  const definitions = registry.observe(workspaceDefinitionsFacet)
  const areas = registry.observe(workspaceAreasFacet)
  const project = { kind: 'cloud' as const, id: 'project' }
  for (let i = 0; i < 2; i++) {
    await registry.replace(extensions, manufacture)
    expect(areas.value.map((area) => area.id)).toEqual([
      'factory.projects',
      'factory.files',
      'factory.viewer',
      'factory.history',
      'factory.jobs',
      'factory.part',
    ])
    expect(
      resolveWorkspace(definitions.value, { tab: { scope: 'global' } })?.id
    ).toBe('manufacture')
    expect(
      resolveWorkspace(definitions.value, {
        tab: { scope: 'project', project },
      })?.id
    ).toBe('manufacture-project')
    const match = (path: string) =>
      resolveWorkspace(definitions.value, {
        tab: { scope: 'file', file: { path, project } },
      })
    expect(match('main.kcl')?.id).toBe('manufacture-kcl')
    expect(match('main.kcl')?.layout).toMatchObject({
      kind: 'split',
      direction: 'horizontal',
      children: [
        { areaId: 'factory.projects' },
        { areaId: 'files' },
        { areaId: 'kcl.modeling' },
        {
          kind: 'split',
          direction: 'vertical',
          children: [{ areaId: 'factory.part' }, { areaId: 'factory.history' }],
        },
      ],
    })
    expect(match('README.md')).toBeUndefined()
    const [navigation] = registry.get(navigationFacet)
    const target = (search: string) =>
      navigation.read(new URL('https://app.zoo.dev/project/id?' + search))
    expect(
      target('workspace=manufacture-project&file=main.kcl')?.workspace
    ).toBe('manufacture-kcl')
    expect(
      target('workspace=manufacture-kcl&file=bracket.STEP')?.workspace
    ).toBe('manufacture-file')
    expect(target('workspace=manufacture-file&file=main.kcl')?.workspace).toBe(
      'manufacture-kcl'
    )
    expect(target('workspace=other&file=main.kcl')).toBeUndefined()
    expect(match('bracket.STEP')?.layout).toMatchObject({
      children: [
        { areaId: 'factory.projects' },
        { areaId: 'files' },
        { areaId: 'factory.viewer' },
        {
          kind: 'split',
          direction: 'vertical',
          children: [{ areaId: 'factory.part' }, { areaId: 'factory.history' }],
        },
      ],
    })
    await registry.replace(extensions, [])
    expect(areas.value).toEqual([])
    expect(definitions.value).toEqual([])
    expect(registry.optional(factoryService)).toBeUndefined()
  }
})

it('handles a dropped part, reviews and edits the draft locally, and writes only after explicit confirmation', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal')
  await registry.configure([
    provide(factoryService, signal({ account, generation: 1 })),
    provide(routerService, createRouterRegistryService()),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith('/materials'))
        return Response.json({ items: [{ name: 'Aluminum' }] })
      if (path.endsWith('/finishes'))
        return Response.json({ items: [{ name: 'Anodized' }] })
      if (path === '/user/addresses' && init?.method === 'POST')
        return Response.json(
          { id: 'card', revision_id: 'revision' },
          { status: 201 }
        )
      if (path === '/user/addresses') return Response.json({ items: [] })
      if (path === '/user/factory/jobs' && init?.method === 'POST')
        return Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
      return new Response(null, { status: 404 })
    })
  vi.stubGlobal('fetch', request)
  const show = () =>
    render(
      <MemoryRouter>
        <GlobalFactoryArea />
      </MemoryRouter>
    )
  const initial = show()
  const drop = (files: File[]) =>
    fireEvent.drop(screen.getByText('Drop a part here'), {
      dataTransfer: { files },
    })
  const file = new File(['ISO-10303-21;'], 'shaft.STP')
  drop([file, file])
  expect(await screen.findByRole('alert')).toHaveTextContent('one part')
  drop([new File(['test'], 'wrong.txt')])
  expect(await screen.findByText(/Choose a STEP/)).toBeVisible()
  drop([file])
  expect(await screen.findByText('shaft.STP')).toBeVisible()
  await screen.findByText('Review job')
  for (const [name, value] of Object.entries({
    Material: 'Aluminum',
    Finish: 'Anodized',
    Quantity: '3',
    Recipient: 'Person',
    Phone: '2025550100',
    'Street address': '100 Sample Street',
    City: 'Example',
    State: 'CA',
    ZIP: '90001',
  })) {
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
  }
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }))
  const writes = () =>
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  initial.unmount()
  const back = show()
  expect(await screen.findByLabelText('Quantity')).toHaveValue(3)
  expect(screen.getByLabelText('Recipient')).toHaveValue('Person')
  click('Review job')
  expect(await screen.findByText('Confirm and submit')).toBeVisible()
  back.unmount()
  show()
  expect(await screen.findByText('Confirm and submit')).toBeVisible()
  await screen.findByText('Review job')
  click('Edit details')
  expect(screen.getByLabelText('Quantity')).toHaveValue(3)
  click('Review job')
  expect(writes()).toHaveLength(0)
  click('Confirm and submit')
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(writes()).toHaveLength(2)
  expect(account.jobs.value[0]).toMatchObject({
    title: 'shaft.STP',
    id: 'job-5',
  })
  expect(
    screen
      .getAllByRole('link', { name: 'View job in Factory' })[0]
      .getAttribute('href')
  ).toContain('job=job-5')
  account.dispose()
})

it('opens Manufacture for the current KCL file from the header and hides the shortcut once there', async () => {
  registry = new Registry()
  await registry.configure([manufacture])
  const [{ Component }] = registry.get(appHeaderEndItemsFacet)
  const options = registry
    .get(workspaceDefinitionsFacet)
    .map((item) => item.workspace)
  const select = vi.fn()
  const header = (id: string) => (
    <WorkspaceSelectionContext.Provider
      value={{
        workspace: options.find((item) => item.id === id),
        options,
        select,
        settingsHref: '',
      }}
    >
      <Component className="" />
    </WorkspaceSelectionContext.Provider>
  )
  const view = render(header('modeling'))
  fireEvent.click(
    screen.getByRole('button', { name: 'Request a Factory quote' })
  )
  expect(select).toHaveBeenCalledWith('manufacture-kcl')
  view.rerender(header('manufacture-kcl'))
  expect(screen.queryByRole('button')).toBeNull()
})

it('searches accessible projects independently and opens them in Manufacture', async () => {
  registry = new Registry()
  await registry.configure([
    homeProjects,
    provide(routerService, createRouterRegistryService()),
    contribute(homeProjectEntriesFacet, (): HomeProjectEntryContribution[] => [
      {
        source: 'remote',
        status: 'cloud-only',
        readWriteAccess: true,
        remoteProjectId: 'one/two',
        name: 'Plate',
      },
      {
        source: 'remote',
        status: 'cloud-only',
        readWriteAccess: true,
        remoteProjectId: 'block',
        name: 'Block',
      },
      {
        source: 'local',
        status: 'local',
        readWriteAccess: false,
        localProjectPath: '/private',
        name: 'Private',
      },
    ]),
  ])
  render(
    <MemoryRouter>
      <Projects />
      <Projects />
    </MemoryRouter>
  )
  const [left, right] = screen.getAllByRole('searchbox')
  fireEvent.change(left, { target: { value: 'plate' } })
  expect(screen.getAllByRole('link', { name: 'Plate' })).toHaveLength(2)
  expect(screen.getAllByRole('link', { name: 'Block' })).toHaveLength(1)
  expect(screen.queryByText('Private')).toBeNull()
  expect(right).toHaveValue('')
  expect(screen.getAllByRole('link', { name: 'Plate' })[0]).toHaveAttribute(
    'href',
    '/project/one%2Ftwo?workspace=manufacture-project'
  )
  fireEvent.change(left, { target: { value: 'missing' } })
  expect(screen.getByText('No matching projects.')).toBeVisible()
})

const jobId = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
const job = {
  id: jobId,
  created_at: '2026-03-10T12:00:00Z',
  updated_at: '2026-03-12T12:00:00Z',
  status: 'in_production',
}

it('pages through org jobs, keeps the list on refresh failure and loads only the selected job', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', true, 'Workshop')
  await registry.configure([
    provide(factoryService, signal({ account, generation: 1 })),
    provide(routerService, createRouterRegistryService()),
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
  render(<RecentJobs />)
  const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole('button', { name }))
  expect(screen.getByText('Workshop')).toBeVisible()
  expect(screen.getByText('In production')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  click('Load more')
  expect(await screen.findByText('Archived')).toBeVisible()
  expect(screen.getAllByText('Job c2965d7f')).toHaveLength(1)
  expect(account.jobs.value.map((item) => item.id)).toEqual([jobId])
  expect(String(request.mock.calls[1][0])).toContain('page_token=next-token')
  click(/Job c2965d7f/)
  expect(await screen.findByText('bracket.step')).toBeVisible()
  expect(screen.getByText('Aluminum')).toBeVisible()
  expect(screen.getByText('Quote expires')).toBeVisible()
  expect(screen.queryByText('irrelevant')).toBeNull()
  expect(String(request.mock.calls[2][0])).toContain(
    '/org/factory/jobs/' + jobId
  )
  click('All jobs')
  click('Refresh jobs')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load jobs'
  )
  expect(screen.getByText('Job c2965d7f')).toBeVisible()
  click('Refresh jobs')
  expect(await screen.findByText('No jobs yet')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(
    request.mock.calls.every(
      ([, init]) => !init?.method || init.method === 'GET'
    )
  ).toBe(true)
  account.dispose()
})

it('opens a personal job from Homebase even if it is not on the first page, and can retry a failed detail', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal account')
  const router = createRouterRegistryService()
  router.setLocation({
    ...router.location.peek(),
    search: '?workspace=manufacture&job=' + jobId,
  })
  await registry.configure([
    provide(factoryService, signal({ account, generation: 1 })),
    provide(routerService, router),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ job }))
  vi.stubGlobal('fetch', request)
  render(<RecentJobs />)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('In production')).toBeVisible()
  expect(String(request.mock.calls[0][0])).toContain(
    '/user/factory/jobs/' + jobId
  )
  expect(
    screen.getByRole('link', { name: 'View job in Factory' })
  ).toHaveAttribute(
    'href',
    expect.stringContaining('/account/manufacturing?job=' + jobId)
  )
  account.dispose()
})
