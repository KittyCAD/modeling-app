import '@src/lib/projectSession/next/testFeature'
import { readFileSync } from 'node:fs'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { Client } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { libraryProjectWorkspaceFacet } from '@src/lib/home/registry/contract'
import { recentProjectHref } from '@src/lib/workspaces/tabs'
import { RecentJobs } from '@src/lib/manufacturing/RecentJobs'
import { GlobalFactoryArea } from '@src/lib/manufacturing/FactoryArea'
import manufacture from '@src/lib/manufacturing/registry'
import { workspaceGuide } from '@src/lib/assemblyInstructions/registry/workspaceGuide'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  navigationFacet,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import {
  createArrangement,
  leaves,
  updateLayout,
  validLayout,
  type Layout,
} from '@src/lib/workspaces/layout'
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
      'factory.history',
      'factory.jobs',
      'factory.part',
      'factory.make',
      'home.manufacture',
    ])
    const home = resolveWorkspace(definitions.value, {
      tab: { scope: 'global' },
    })
    expect(home?.id).toBe('manufacture')
    expect(leaves(home!.layout).map((item) => item.areaId)).toEqual([
      'home.libraries',
      'factory.files',
      'factory.viewer',
      'assembly-guide.start',
      'factory.jobs',
      'factory.history',
    ])
    const projectWorkspace = resolveWorkspace(definitions.value, {
      tab: { scope: 'project', project },
    })
    expect(projectWorkspace?.id).toBe('manufacture-project')
    expect(leaves(projectWorkspace!.layout)).toContainEqual(
      expect.objectContaining({ areaId: 'assembly-guide', scope: 'project' })
    )
    for (const { workspace } of definitions.value) {
      expect(validLayout(workspace.layout, workspace.defaultScope)).toBe(true)
    }
    const match = (path: string) =>
      resolveWorkspace(definitions.value, {
        tab: { scope: 'file', file: { path, project } },
      })
    expect(match('main.kcl')?.id).toBe('manufacture-kcl')
    expect(match('main.kcl')?.layout).toMatchObject({
      kind: 'split',
      direction: 'horizontal',
      children: [
        {
          direction: 'vertical',
          children: [{ areaId: 'home.libraries' }, { areaId: 'files' }],
        },
        { areaId: 'kcl.modeling' },
        { areaId: 'assembly-guide', scope: 'project' },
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
        {
          direction: 'vertical',
          children: [{ areaId: 'home.libraries' }, { areaId: 'files' }],
        },
        { areaId: 'factory.viewer' },
        { areaId: 'assembly-guide', scope: 'project' },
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

it('saves Manufacture changes with Assembly Instructions off and restores the guide in place', async () => {
  registry = new Registry()
  const guide = slot([workspaceGuide])
  await registry.configure([manufacture, guide])
  const areas = registry.observe(workspaceAreasFacet)
  const workspaces = registry.get(workspaceDefinitionsFacet)
  expect(workspaces).toHaveLength(4)
  for (const { workspace } of workspaces) {
    const otherAreas = leaves(workspace.layout)
      .filter((item) => item.id !== 'guide')
      .map(({ areaId, scope }) => ({ id: areaId, scope }))
    let stored: string | null = null
    const open = () =>
      createArrangement(
        workspace,
        undefined,
        {
          getItem: () => stored,
          setItem: (_, value) => {
            stored = value
          },
        },
        () => [...otherAreas, ...areas.value]
      )
    const tab = open()
    tab.set(
      updateLayout(tab.get(), 'guide', (node) => ({ ...node, collapsed: true }))
    )
    await registry.replace(guide, [])
    expect(
      areas.value.some((entry) => entry.id.startsWith('assembly-guide'))
    ).toBe(false)
    tab.set(
      updateLayout(tab.get(), 'history', (node) => ({
        ...node,
        collapsed: true,
      }))
    )
    expect(tab.problem.value).toBeUndefined()
    const reopened = open()
    expect(reopened.get()).toEqual(tab.get())
    reopened.set(
      updateLayout(reopened.get(), 'job', (node) => ({
        ...node,
        collapsed: true,
      }))
    )
    expect(reopened.problem.value).toBeUndefined()
    await registry.replace(guide, [workspaceGuide])
    const restored = leaves(open().get())
    expect(
      restored.filter((node) => node.collapsed).map((node) => node.id)
    ).toEqual(['guide', 'job', 'history'])
    const type = restored.find((node) => node.id === 'guide')?.areaId
    expect(areas.value.some((entry) => entry.id === type)).toBe(true)
  }
})

it('upgrades the previous Manufacture layout once without resetting custom arrangements', async () => {
  registry = new Registry()
  await registry.configure([manufacture])
  const workspace = registry
    .get(workspaceDefinitionsFacet)
    .find((item) => item.workspace.id === 'manufacture-kcl')!.workspace
  const preset = workspace.layout
  if (preset.kind !== 'split' || preset.children[0].kind !== 'split')
    throw new Error('Expected the Manufacture browser')
  const [browser, viewer, , factory] = preset.children
  const [libraries, files] = browser.children
  if (files.kind !== 'area') throw new Error('Expected the Project Files area')
  const previous: Layout = {
    ...preset,
    sizes: [21, 15, 38, 26],
    children: [libraries, { ...files, collapsed: true }, viewer, factory],
  }
  const restore = (root: Layout, defaultVersion = 4) =>
    createArrangement(workspace, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 4,
          statusBar: { start: [], end: [], hidden: [] },
          workspace: workspace.id,
          defaultVersion,
          root,
        }),
      setItem: vi.fn(),
    }).get()
  const restored = restore(previous)
  expect(leaves(restored).map((item) => item.areaId)).toEqual(
    leaves(preset).map((item) => item.areaId)
  )
  expect(
    leaves(restored).find((item) => item.areaId === 'files')?.collapsed
  ).toBe(true)
  expect(restore(restored, 5)).toEqual(restored)
  expect(restore(viewer)).toEqual(viewer)
})

it('handles a dropped STEP assembly, reviews and edits the draft locally, and writes only after explicit confirmation', async () => {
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
    fireEvent.drop(screen.getByText('Drop a part or assembly here'), {
      dataTransfer: { files },
    })
  const assembly = readFileSync(
    'rust/kcl-lib/tests/kcl_samples/multi-axis-robot/exported_step.step',
    'utf8'
  )
  const file = new File([assembly], 'robot.STP')
  drop([file, file])
  expect(await screen.findByRole('alert')).toHaveTextContent('one model file')
  drop([new File(['test'], 'wrong.txt')])
  expect(await screen.findByText(/Choose a STEP/)).toBeVisible()
  drop([file])
  expect(await screen.findByText('robot.STP')).toBeVisible()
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
    title: 'robot.STP',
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

it('uses the shared Libraries Area and keeps project opens in Manufacture only while active', async () => {
  registry = new Registry()
  const router = createRouterRegistryService()
  await registry.configure([provide(routerService, router), manufacture])
  const presets = registry.get(workspaceDefinitionsFacet)
  expect(presets).toHaveLength(4)
  for (const { workspace } of presets) {
    expect(workspace.layout).toMatchObject({
      children: [
        {
          children: [
            { areaId: 'home.libraries', scope: 'global' },
            { id: 'files' },
          ],
        },
        {},
        { id: 'guide' },
        {},
      ],
    })
    router.setLocation({
      ...router.location.peek(),
      search: '?workspace=' + workspace.id,
    })
    expect(
      recentProjectHref(
        { remoteProjectId: 'one/two' },
        registry.get(libraryProjectWorkspaceFacet)
      )
    ).toBe('/project/one%2Ftwo?workspace=manufacture-project')
    expect(
      recentProjectHref(
        { localProjectPath: '/plate' },
        registry.get(libraryProjectWorkspaceFacet)
      )
    ).toBe('/local/%2Fplate?workspace=manufacture-project')
  }
  router.setLocation({ ...router.location.peek(), search: '?workspace=home' })
  expect(registry.get(libraryProjectWorkspaceFacet)).toBeUndefined()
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
