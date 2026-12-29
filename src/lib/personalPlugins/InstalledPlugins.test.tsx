import { afterEach, expect, it, vi } from 'vitest'
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    settings: { useSettings: () => ({}) },
    userFeatures: { useContext: () => ({}) },
  }),
}))
import { cleanup, render, screen } from '@testing-library/react'
import { requireSuccess } from '@src/lib/editors/testViews'
import { Registry } from 'plankton'
import { InstalledPluginsSection } from '@src/lib/personalPlugins/InstalledPlugins'
import { commandsFacet } from '@src/registry/contracts/commands'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import { createPersonalPluginsExtension } from '@src/lib/personalPlugins/registry'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import {
  compiledHello,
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
  await host.required(personalPluginsService).settled()
  return host
}

it.each([
  { permission: 'unsupported', approved: ['unsupported'] },
  { permission: 'ui.notify', approved: [] },
])(
  'rejects missing or unsupported grants for $permission before saving or publishing',
  async ({ permission, approved }) => {
    const fixture = pluginStorageFixture()
    const host = await startHost(fixture)
    const manager = host.required(personalPluginsService)
    const source = requireSuccess(await compiledHello('Hello!', [permission]))
    const error = await manager.install(
      source,
      { kind: 'snapshot' },
      new Set(approved)
    )
    expect(error).toBeInstanceOf(Error)
    await manager.settled()
    expect(fixture.contents).toBeUndefined()
    expect(manager.entries.value).toHaveLength(0)
    expect(host.get(commandsFacet)).toHaveLength(0)
  }
)

it('shows an approved snapshot in Settings and restores its command and grants after restart', async () => {
  const fixture = pluginStorageFixture()
  const host = await startHost(fixture)
  expect(host.get(workspaceAreasFacet)).toEqual([])
  const manager = host.required(personalPluginsService)
  const reviewed = requireSuccess(await compiledHello('Reviewed contents'))
  requireSuccess(
    await manager.install(
      reviewed,
      { kind: 'snapshot' },
      new Set(['ui.notify'])
    )
  )
  await manager.settled()
  render(<InstalledPluginsSection registry={host} />)
  expect(screen.getByRole('article', { name: 'Hello' })).toBeVisible()
  expect(host.get(commandsFacet).map(({ displayName }) => displayName)).toEqual(
    ['Hello: Say hello']
  )

  cleanup()
  await host.dispose()
  const restarted = await startHost(fixture)
  const [entry] = restarted.required(personalPluginsService).entries.value
  const snapshot = entry.installation.source
  if (snapshot.kind !== 'snapshot') throw new Error('Expected a snapshot')
  expect(await fixture.storage.readSnapshot(snapshot.reference)).toBe(
    reviewed.source
  )
  expect(entry.granted.value).toEqual(['ui.notify'])
  expect(restarted.get(commandsFacet)).toHaveLength(1)
})
