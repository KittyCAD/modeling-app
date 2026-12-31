import {
  createManagedPluginSnapshot,
  newInstallationId,
} from '@src/lib/personalPlugins/persistence'
import { afterEach, expect, it, vi } from 'vitest'
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    settings: { useSettings: () => ({}) },
    userFeatures: { useContext: () => ({}) },
  }),
}))
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react'
import { requireSuccess } from '@src/lib/editors/testViews'
import { Registry } from 'plankton'
import { InstalledPluginsSection } from '@src/lib/personalPlugins/InstalledPlugins'
import { commandsFacet } from '@src/registry/contracts/commands'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import { createPersonalPluginsExtension } from '@src/lib/personalPlugins/registry'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import {
  compiledHello,
  installSnapshot,
  pluginStorageFixture,
} from '@src/lib/personalPlugins/testSupport'

let registry: Registry | undefined
afterEach(async () => {
  cleanup()
  await registry?.dispose()
})

async function startHost(fixture: ReturnType<typeof pluginStorageFixture>) {
  const host = new Registry()
  registry = host
  await host.configure([createPersonalPluginsExtension(fixture.storage)])
  const manager = host.required(personalPluginsService)
  await vi.waitFor(() =>
    expect(manager.ready.value && !manager.busy.value).toBe(true)
  )
  return host
}

it.each([
  { permission: 'unsupported', approved: ['unsupported'] },
  { permission: 'ui.notify', approved: [] },
])(
  'rejects missing or unsupported grants for $permission before saving or publishing',
  async ({ permission, approved }) => {
    const fixture = pluginStorageFixture()
    const source = requireSuccess(await compiledHello('Hello!', [permission]))
    const error = await installSnapshot(
      fixture.storage,
      source,
      new Set(approved)
    )
    expect(error).toBeInstanceOf(Error)
    const host = await startHost(fixture)
    const manager = host.required(personalPluginsService)
    expect(fixture.contents).toBeUndefined()
    expect(manager.entries.value).toHaveLength(0)
    expect(host.get(commandsFacet)).toHaveLength(0)
  }
)

it('shows an approved snapshot in Settings and restores its command and grants after restart', async () => {
  const fixture = pluginStorageFixture()
  const reviewed = requireSuccess(await compiledHello('Reviewed contents'))
  requireSuccess(await installSnapshot(fixture.storage, reviewed))
  const host = await startHost(fixture)
  expect(host.get(workspaceAreasFacet)).toMatchObject([
    { id: 'personalPlugins.builder' },
  ])
  render(<InstalledPluginsSection registry={host} />)
  expect(screen.getByRole('article', { name: 'Hello' })).toBeVisible()
  expect(host.get(commandsFacet).map(({ displayName }) => displayName)).toEqual(
    ['Hello: Say hello']
  )

  cleanup()
  await host.dispose()
  const restarted = await startHost(fixture)
  const [entry] = restarted.required(personalPluginsService).entries.value
  const snapshot = requireSuccess(await fixture.storage.load()).preferences
    .installations[0].source
  if (snapshot.kind !== 'snapshot') throw new Error('Expected a snapshot')
  expect(await fixture.storage.readSnapshot(snapshot.reference)).toBe(
    reviewed.source
  )
  expect(entry.grants).toEqual(['ui.notify'])
  expect(restarted.get(commandsFacet)).toHaveLength(1)
})

it('lets Settings revoke and approve the saved snapshot without exposing its runtime', async () => {
  const fixture = pluginStorageFixture()
  requireSuccess(
    await installSnapshot(
      fixture.storage,
      requireSuccess(await compiledHello())
    )
  )
  const host = await startHost(fixture)
  const settings = host.required(personalPluginsService)
  expect(settings).not.toHaveProperty('dispose')
  expect(settings).not.toHaveProperty('install')
  expect(settings.entries.value[0]).not.toHaveProperty('session')
  render(<InstalledPluginsSection registry={host} />)
  expect(screen.getByRole('checkbox', { name: 'Hello' })).toBeChecked()
  expect(screen.getByText('Revoke permissions')).not.toBeVisible()
  fireEvent.click(screen.getByText('Manage access and installation'))
  fireEvent.click(screen.getByRole('button', { name: 'Revoke permissions' }))
  const approve = await screen.findByRole('button', {
    name: 'Approve requested permissions',
  })
  await waitFor(() => expect(approve).toBeEnabled())
  expect(host.get(commandsFacet)).toHaveLength(0)
  fireEvent.click(approve)
  await waitFor(() => expect(host.get(commandsFacet)).toHaveLength(1))
  expect(settings.entries.value[0].grants).toEqual(['ui.notify'])
})

it('explains unsupported requests without offering approval', async () => {
  const fixture = pluginStorageFixture()
  const source = requireSuccess(
    await compiledHello('Hello', ['unknown.access'])
  )
  const copy = requireSuccess(await createManagedPluginSnapshot(source.source))
  requireSuccess(
    await fixture.storage.save(
      {
        version: 1,
        settings: [],
        installations: [
          {
            id: requireSuccess(newInstallationId()),
            pluginId: source.manifest.id,
            name: source.manifest.name,
            enabled: true,
            grants: [],
            source: { kind: 'snapshot', reference: copy.reference },
          },
        ],
      },
      null,
      copy
    )
  )
  const host = await startHost(fixture)
  render(<InstalledPluginsSection registry={host} />)
  expect(screen.getByText(/cannot grant: unknown.access/)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Approve requested permissions' })
  ).toBeNull()
  expect(host.get(commandsFacet)).toHaveLength(0)
})
