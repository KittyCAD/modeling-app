import { Registry, contribute, slot } from 'plankton'
import { expect, it, vi } from 'vitest'
import { coreRegistryItems } from '@src/registry/registry'
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import navigation from '@src/lib/navigation/registry'
import { settingsPersistence } from '@src/lib/settings/navigation'

// Registry assembly needs the Wasm provider, but no model needs to execute.
vi.mock(import('@src/lang/wasmUtils'), async (original) => ({
  ...(await original()),
  initialiseWasm: () => new Promise<never>(() => {}),
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

it('assembles the bundled URL fields without duplicate parameters', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure(coreRegistryItems)
  expect(registry.get(urlPersistenceFacet)).toContainEqual(settingsPersistence)
})

const filter = contribute(urlPersistenceFacet, () => ({
  kind: 'field' as const,
  key: 'filter',
  owner: 'jobs.filter',
  publish: () => undefined,
  restore: () => {},
}))
const conflicting = contribute(urlPersistenceFacet, () => ({
  ...settingsPersistence,
  key: 'ui.filter',
  owner: 'libraries.filter',
}))

it('reports the serialized parameter and both owners before the browser mounts', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await expect(
    registry.configure([navigation, filter, conflicting])
  ).rejects.toThrow(/"ui\.filter".*"jobs\.filter".*"libraries\.filter"/)
})

it('checks new contributions when a plugin is enabled', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const plugin = slot([])
  await registry.configure([navigation, filter, plugin])
  await expect(registry.replace(plugin, [conflicting])).rejects.toThrow(
    /ui\.filter/
  )
})
