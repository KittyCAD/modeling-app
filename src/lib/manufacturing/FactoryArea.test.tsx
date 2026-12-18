import { readFileSync } from 'node:fs'
import { FactoryShortcut } from '@src/lib/manufacturing/FactoryShortcut'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { Client } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { libraryProjectWorkspaceFacet } from '@src/lib/home/registry/contract'
import { recentProjectHref } from '@src/lib/workspaces/tabs'
import { RecentJobs } from '@src/lib/manufacturing/RecentJobs'
import { ManufacturingArea } from '@src/lib/designAreas/DesignAreas'
import { GlobalFactoryArea } from '@src/lib/manufacturing/FactoryArea'
import manufacture from '@src/lib/manufacturing/registry'
import { workspaceGuide } from '@src/lib/assemblyInstructions/registry/workspaceGuide'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  navigationFacet,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { area } from '@src/lib/workspaces/presets'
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
    const projectWorkspace = resolveWorkspace(definitions.value, {
      tab: { scope: 'project', project },
    })
    expect(projectWorkspace?.id).toBe('manufacture-project')
    const expectedLayout = (viewer: string, scope: 'global' | 'project') => ({
      direction: 'horizontal',
      sizes: [70, 30],
      children: [
        {
          direction: 'horizontal',
          sizes: [20, 26.412, 30.588],
          children: [
            {
              direction: 'vertical',
              sizes: [77.356, 22.644],
              children: [
                { areaId: 'cad' },
                {
                  areaId: scope === 'global' ? 'factory.files' : 'files',
                  scope,
                },
              ],
            },
            { areaId: viewer },
            {
              direction: 'vertical',
              sizes: [50, 50],
              children: [
                { areaId: 'manufacturing' },
                {
                  areaId: scope === 'global' ? 'factory.jobs' : 'factory.part',
                  scope,
                },
              ],
            },
          ],
        },
        {
          areaId: scope === 'global' ? 'home.composer' : 'ttc',
          scope,
          collapsed: true,
        },
      ],
    })
    expect(home?.layout).toMatchObject(
      expectedLayout('factory.viewer', 'global')
    )
    expect(projectWorkspace?.layout).toMatchObject(
      expectedLayout('factory.viewer', 'project')
    )
    for (const { workspace } of definitions.value) {
      expect(validLayout(workspace.layout, workspace.defaultScope)).toBe(true)
    }
    const match = (path: string) =>
      resolveWorkspace(definitions.value, {
        tab: { scope: 'file', file: { path, project } },
      })
    expect(match('main.kcl')?.id).toBe('manufacture-kcl')
    expect(match('main.kcl')?.layout).toMatchObject(
      expectedLayout('kcl.modeling', 'project')
    )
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
    expect(match('bracket.STEP')?.layout).toMatchObject(
      expectedLayout('factory.viewer', 'project')
    )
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
    const otherAreas = leaves(workspace.layout).map(({ areaId, scope }) => ({
      id: areaId,
      scope,
    }))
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
    const withGuide = updateLayout(tab.get(), 'manufacturing', () =>
      workspace.defaultScope === 'global'
        ? area('guide', 'global', 'assembly-guide.start')
        : area('guide', 'project', 'assembly-guide')
    )
    tab.set(
      updateLayout(withGuide, 'guide', (node) => ({ ...node, collapsed: true }))
    )
    await registry.replace(guide, [])
    expect(
      areas.value.some((entry) => entry.id.startsWith('assembly-guide'))
    ).toBe(false)
    tab.set(
      updateLayout(tab.get(), 'viewer', (node) => ({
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
    ).toEqual(expect.arrayContaining(['guide', 'job', 'viewer']))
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
  const viewer = area('viewer', 'file', 'kcl.modeling')
  const previous: Layout = {
    kind: 'split',
    id: 'manufacture',
    direction: 'horizontal',
    sizes: [21, 15, 38, 26],
    children: [
      area('home.libraries', 'global'),
      area('files', 'project', 'files', true),
      viewer,
      {
        kind: 'split',
        id: 'factory',
        direction: 'vertical',
        sizes: [68, 32],
        children: [
          area('job', 'project', 'factory.part'),
          area('history', 'global', 'factory.history'),
        ],
      },
    ],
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
  expect(leaves(restored).map((item) => item.areaId)).toEqual([
    'home.libraries',
    'files',
    'kcl.modeling',
    'assembly-guide',
    'factory.part',
    'factory.history',
  ])
  expect(
    leaves(restored).find((item) => item.areaId === 'files')?.collapsed
  ).toBe(true)
  expect(restore(restored, 5)).toEqual(restored)
  expect(restore(viewer)).toEqual(viewer)
})

it('keeps job details when replacing the captured part in step 1', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal')
  vi.spyOn(account, 'catalog').mockResolvedValue({
    materials: ['Aluminum'],
    finishes: ['Anodized'],
    addresses: [],
  })
  account.draft.value = {
    part: {
      entry: 'bracket.kcl',
      source: 'Fixture',
      capturedAt: new Date(),
      files: [
        { path: 'main.kcl', data: new Blob(['model']) },
        { path: 'pin.step', data: new Blob(['import']) },
      ],
    },
    fields: { quantity: '3' },
  }
  await registry.configure([
    provide(factoryService, signal({ account, generation: 1 })),
  ])
  render(<GlobalFactoryArea />)
  expect(await screen.findByLabelText('Quantity')).toHaveValue(3)
  expect(screen.getByText('Read-only')).toBeVisible()
  expect(screen.getByText('bracket.kcl (sent as main.kcl)')).toBeVisible()
  expect(screen.getByText('pin.step')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Recipient'), {
    target: { value: 'Sam' },
  })
  fireEvent.change(screen.getByLabelText('Notes (optional)'), {
    target: { value: 'Deburr edges' },
  })
  fireEvent.click(screen.getByLabelText('Request expedited shipping'))
  fireEvent.click(screen.getByRole('button', { name: 'Change part in step 1' }))
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /1\s*Part/
  )
  expect(screen.getByRole('button', { name: 'Choose file' })).toBeVisible()
  expect(account.draft.peek().part).toBeUndefined()
  fireEvent.change(screen.getByLabelText('Part file'), {
    target: { files: [new File(['replacement'], 'replacement.step')] },
  })
  expect(await screen.findByText('replacement.step')).toBeVisible()
  expect(screen.queryByText('pin.step')).toBeNull()
  expect(await screen.findByLabelText('Quantity')).toHaveValue(3)
  expect(screen.getByLabelText('Recipient')).toHaveValue('Sam')
  expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr edges')
  expect(screen.getByLabelText('Request expedited shipping')).toBeChecked()
  account.dispose()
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
  const progress = within(screen.getByRole('list', { name: 'Job progress' }))
  const steps = progress.getAllByRole('listitem')
  expect(steps).toHaveLength(3)
  expect(steps[0]).toHaveTextContent(/1\s*Part/)
  expect(steps[1]).toHaveTextContent(/2\s*Details/)
  expect(steps[2]).toHaveTextContent(/3\s*Review/)
  const currentStep = () => screen.getByRole('listitem', { current: 'step' })
  expect(currentStep()).toBe(steps[0])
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
  expect(currentStep()).toBe(steps[1])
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
  expect(currentStep()).toHaveTextContent(/3\s*Review/)
  expect(
    screen.queryByRole('button', { name: 'Change part in step 1' })
  ).toBeNull()
  back.unmount()
  show()
  expect(await screen.findByText('Confirm and submit')).toBeVisible()
  await screen.findByText('Review job')
  click('Edit details')
  expect(currentStep()).toHaveTextContent(/2\s*Details/)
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

it('opens Manufacture for the current KCL file from the status bar and hides the shortcut once there', async () => {
  registry = new Registry()
  await registry.configure([manufacture])
  expect(registry.get(modelingStatusItemsFacet)).toMatchObject([
    { id: 'factory.request', side: 'end', Component: FactoryShortcut },
  ])
  const options = registry
    .get(workspaceDefinitionsFacet)
    .map((item) => item.workspace)
  const select = vi.fn()
  const footer = (id: string) => (
    <WorkspaceSelectionContext.Provider
      value={{
        workspace: options.find((item) => item.id === id),
        options,
        select,
        settingsHref: '',
      }}
    >
      <FactoryShortcut />
    </WorkspaceSelectionContext.Provider>
  )
  const view = render(footer('modeling'))
  fireEvent.click(
    screen.getByRole('button', { name: 'Request a Factory quote' })
  )
  expect(select).toHaveBeenCalledWith('manufacture-kcl')
  view.rerender(footer('manufacture-kcl'))
  expect(screen.queryByRole('button')).toBeNull()
})

it('keeps project opens in Manufacture only while active', async () => {
  registry = new Registry()
  const router = createRouterRegistryService()
  await registry.configure([provide(routerService, router), manufacture])
  const presets = registry.get(workspaceDefinitionsFacet)
  expect(presets).toHaveLength(4)
  for (const { workspace } of presets) {
    expect(leaves(workspace.layout)[0]).toMatchObject({
      areaId: 'cad',
      scope: 'global',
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
    contribute(workspaceAreasFacet, () => ({
      id: 'factory.history',
      scope: 'global' as const,
      label: 'Recent Jobs',
      icon: 'clipboardCheckmark' as const,
      Component: RecentJobs,
    })),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ job }))
  vi.stubGlobal('fetch', request)
  render(<ManufacturingArea welcome={null} libraries={null} />)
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
