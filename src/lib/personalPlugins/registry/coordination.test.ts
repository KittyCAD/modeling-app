import { expect, it, vi } from 'vitest'
import { factory, Registry, slot } from 'plankton'
import {
  registryReplacements,
  registryUpdates,
} from '@src/lib/registryReplacements/registry/coordination'
import { createPersonalPluginsExtension } from '@src/lib/personalPlugins/registry'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import {
  compiledHello,
  installSnapshot,
  pluginStorageFixture,
} from '@src/lib/personalPlugins/testSupport'
import { requireSuccess } from '@src/lib/editors/testViews'
import { commandsFacet } from '@src/registry/contracts/commands'

it('unmounts the plugin host while a command withdrawal waits behind account removal', async () => {
  const registry = new Registry()
  const fixture = pluginStorageFixture()
  requireSuccess(
    await installSnapshot(
      fixture.storage,
      requireSuccess(await compiledHello())
    )
  )
  const account = slot([createPersonalPluginsExtension(fixture.storage)])
  const release = Promise.withResolvers<undefined>()
  let removeAccount!: () => Promise<void>
  const accounts = factory({
    dependencies: { enqueue: registryReplacements },
    create({ enqueue }, scope) {
      removeAccount = () =>
        enqueue(async () => {
          await release.promise
          await scope.replace(account, [])
        })
      return { items: [account] }
    },
  })
  await registry.configure([accounts])
  const plugins = registry.required(personalPluginsService)
  await vi.waitFor(() => expect(registry.get(commandsFacet)).toHaveLength(1))
  const id = plugins.entries.value[0].installation.id
  const removal = removeAccount()
  try {
    // Disabling stops the callback immediately. Its registry withdrawal must
    // wait for the account change, which disposes the session that requested it.
    requireSuccess(await plugins.setEnabled(id, false))
    expect(registry.get(commandsFacet)).toHaveLength(1)
  } finally {
    release.resolve(undefined)
    await removal
    await registry.required(registryUpdates).settled()
  }
  expect(registry.optional(personalPluginsService)).toBeUndefined()
  expect(registry.get(commandsFacet)).toHaveLength(0)
  await registry.dispose()
})
