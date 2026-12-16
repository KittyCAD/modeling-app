import '@src/lib/projectSession/next/testFeature'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { Client } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { GlobalFactoryArea } from '@src/lib/manufacturing/FactoryArea'
import manufacture from '@src/lib/manufacturing/registry'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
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
    expect(match('README.md')).toBeUndefined()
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
  render(
    <MemoryRouter>
      <GlobalFactoryArea />
    </MemoryRouter>
  )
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
  click('Review job')
  expect(await screen.findByText('Confirm and submit')).toBeVisible()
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
