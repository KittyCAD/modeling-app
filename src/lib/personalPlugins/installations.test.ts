import { firstCommand } from '@src/lib/personalPlugins/testCommand'
import { requireSuccess } from '@src/lib/editors/testViews'
import {
  createPluginInstallations,
  type PluginInstallations,
} from '@src/lib/personalPlugins/installations'
import {
  createFilePluginStorage,
  newInstallationId,
  serializePluginPreferences,
} from '@src/lib/personalPlugins/persistence'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import {
  compiledHello,
  helloPlugin,
  pluginStorageFixture,
} from '@src/lib/personalPlugins/testSupport'
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('retained plugin installations', () => {
  const managers: PluginInstallations[] = []
  afterEach(async () => {
    await Promise.all(managers.splice(0).map((manager) => manager.dispose()))
  })
  const harness = (fixture = pluginStorageFixture()) => {
    const runtimes = new Map<string, PluginRuntime>()

    const messages: string[] = []
    const manager = createPluginInstallations({
      storage: fixture.storage,
      publish: async (id, runtime) => {
        if (runtime) runtimes.set(id, runtime)
        else runtimes.delete(id)
        return undefined
      },
      notify: (message) => messages.push(message),
    })
    managers.push(manager)
    return { manager, runtimes, messages, fixture }
  }
  const install = async (
    h: ReturnType<typeof harness>,
    permissions = ['ui.notify']
  ) => {
    requireSuccess(await h.manager.restore())
    const source = requireSuccess(await compiledHello('Hello!', permissions))
    requireSuccess(await h.manager.install(source, new Set(permissions)))
    return h.manager.settings.entries.value[0].installation.id
  }

  it('restores the pinned source and grant with a stable identity after restarting', async () => {
    const first = harness()
    const id = await install(first)
    await first.manager.dispose()
    const second = harness(first.fixture)
    requireSuccess(await second.manager.restore())
    expect(second.manager.settings.entries.value[0].installation.id).toBe(id)
    expect(firstCommand(second.runtimes.get(id)!)()).toBeUndefined()
    expect(second.messages).toEqual(['Hello!'])
    const previous = second.runtimes.get(id)!
    requireSuccess(await second.manager.settings.setEnabled(id, false))
    expect(firstCommand(previous)()).toBeInstanceOf(Error)
    const third = harness(first.fixture)
    requireSuccess(await third.manager.restore())
    expect(third.runtimes.size).toBe(0)
    requireSuccess(await third.manager.settings.setEnabled(id, true))
    expect(firstCommand(third.runtimes.get(id)!)()).toBeUndefined()
    expect(third.messages).toEqual(['Hello!'])
  })

  it('requires a fresh approval after revocation and rejects a stale approval', async () => {
    const h = harness()
    const id = await install(h)
    requireSuccess(await h.manager.settings.revokePermissions(id))
    const old = h.manager.settings.entries.value[0].review
    expect(old?.missing).toEqual(['ui.notify'])
    requireSuccess(await h.manager.restore())
    expect(await old?.approve()).toBeInstanceOf(Error)
    expect(h.runtimes.size).toBe(0)
    const current = h.manager.settings.entries.value[0].review
    if (!current) throw new Error('Expected permission review')
    requireSuccess(await current.approve())
    expect(h.runtimes.has(id)).toBe(true)
  })

  it.each(['disable', 'revoke permissions', 'uninstall'] as const)(
    'keeps callbacks stopped and retries a failed %s on disk',
    async (action) => {
      const h = harness()
      const id = await install(h)
      const previous = h.runtimes.get(id)!
      h.fixture.failWrites(new Error('Disk full'))
      const stopping =
        action === 'disable'
          ? h.manager.settings.setEnabled(id, false)
          : action === 'uninstall'
            ? h.manager.settings.uninstall(id)
            : h.manager.settings.revokePermissions(id)
      expect(firstCommand(previous)()).toBeInstanceOf(Error)
      expect(await stopping).toBeInstanceOf(Error)
      await h.manager.settled()
      expect(h.runtimes.has(id)).toBe(false)
      expect(h.manager.settings.entries.value[0].status).toContain(
        'Could not ' + action
      )
      h.fixture.failWrites(undefined)
      requireSuccess(await h.manager.settings.retry(id))
      const restarted = harness(h.fixture)
      requireSuccess(await restarted.manager.restore())
      expect(restarted.runtimes.has(id)).toBe(false)
      const entries = restarted.manager.settings.entries.value
      if (action === 'uninstall') expect(entries).toHaveLength(0)
      else if (action === 'disable')
        expect(entries[0].installation.enabled).toBe(false)
      else expect(entries[0].grants).toEqual([])
    }
  )

  it('revokes grants immediately and does not restore them on restart', async () => {
    const first = harness()
    const id = await install(first)
    const previous = first.runtimes.get(id)!
    const revoking = first.manager.settings.revokePermissions(id)
    expect(firstCommand(previous)()).toBeInstanceOf(Error)
    requireSuccess(await revoking)
    const second = harness(first.fixture)
    requireSuccess(await second.manager.restore())
    expect(second.runtimes.size).toBe(0)
    expect(second.manager.settings.entries.value[0].grants).toEqual([])
  })

  it('removes grants on uninstall and never inherits them for the same declared plugin ID', async () => {
    const h = harness()
    const id = await install(h)
    requireSuccess(await h.manager.settings.uninstall(id))
    const saved = requireSuccess(await h.fixture.storage.load()).preferences
    expect(saved.installations).toEqual([])

    const source = requireSuccess(await compiledHello())
    expect(await h.manager.install(source, new Set())).toBeInstanceOf(Error)
    requireSuccess(await h.manager.install(source, new Set(['ui.notify'])))
    expect(h.manager.settings.entries.value[0].installation.id).not.toBe(id)
  })

  it('never activates an installation whose persistence failed', async () => {
    const h = harness()
    requireSuccess(await h.manager.restore())
    h.fixture.failWrites(new Error('Disk full'))
    expect(
      await h.manager.install(
        requireSuccess(await compiledHello()),
        new Set(['ui.notify'])
      )
    ).toBeInstanceOf(Error)
    expect(h.runtimes.size).toBe(0)
    expect(h.manager.settings.entries.value).toEqual([])
  })

  it('replaces the same plugin across snapshot updates and stops the previous runtime', async () => {
    const h = harness()
    const id = await install(h)
    for (const message of ['first', 'second', 'third'] as const) {
      const previous = h.runtimes.get(id)!
      requireSuccess(
        await h.manager.install(
          requireSuccess(await compiledHello(message)),
          new Set(['ui.notify'])
        )
      )
      expect(h.manager.settings.entries.value).toHaveLength(1)
      expect(h.manager.settings.entries.value[0].installation.id).toBe(id)

      expect(firstCommand(previous)()).toBeInstanceOf(Error)
      expect(h.runtimes.size).toBe(1)
      firstCommand(h.runtimes.get(id)!)()
    }
    expect(h.messages).toEqual(['first', 'second', 'third'])
    const next = harness(h.fixture)
    requireSuccess(await next.manager.restore())
    expect(next.manager.settings.entries.value).toHaveLength(1)
    expect(next.manager.settings.entries.value[0].installation.id).toBe(id)
  })

  it('keeps the working installation when a replacement cannot be saved', async () => {
    const h = harness()
    const id = await install(h)
    const previous = h.runtimes.get(id)!
    h.fixture.failWrites(new Error('Disk full'))
    expect(
      await h.manager.install(
        requireSuccess(await compiledHello('Replacement')),
        new Set(['ui.notify'])
      )
    ).toBeInstanceOf(Error)
    expect(h.manager.settings.entries.value).toHaveLength(1)

    expect(h.runtimes.get(id)).toBe(previous)
    firstCommand(previous)()
    expect(h.messages).toEqual(['Hello!'])
  })

  it('consolidates previously duplicated installations without merging their grants', async () => {
    const original = harness()
    const id = await install(original)
    const saved = requireSuccess(
      await original.fixture.storage.load()
    ).preferences
    await original.manager.dispose()
    const duplicate = requireSuccess(newInstallationId())
    original.fixture.contents = serializePluginPreferences({
      ...saved,
      installations: [
        saved.installations[0],
        { ...saved.installations[0], id: duplicate },
      ],
    })
    const h = harness(original.fixture)
    requireSuccess(await h.manager.restore())
    const previous = [...h.runtimes.values()]
    requireSuccess(
      await h.manager.install(
        requireSuccess(await compiledHello('No grant', [])),
        new Set()
      )
    )
    expect(h.manager.settings.entries.value).toHaveLength(1)
    expect(h.runtimes.size).toBe(1)
    for (const runtime of previous)
      expect(firstCommand(runtime)()).toBeInstanceOf(Error)
    const updated = requireSuccess(await h.fixture.storage.load()).preferences
    expect(updated.installations.map((item) => item.id)).toEqual([id])
    expect(updated.installations[0].grants).toEqual([])
  })

  it('never transfers a grant to a different plugin in a saved snapshot', async () => {
    const h = harness()
    await install(h)
    await h.manager.dispose()
    const saved = requireSuccess(await h.fixture.storage.load()).preferences
    h.fixture.contents = serializePluginPreferences(saved).replace(
      'plugin_id = "hello"',
      'plugin_id = "different"'
    )
    const next = harness(h.fixture)
    requireSuccess(await next.manager.restore())
    expect(next.manager.settings.entries.value[0].status).toContain(
      'different plugin'
    )
    expect(next.runtimes.size).toBe(0)
  })

  it('does not start a reviewed snapshot if it was disabled during approval', async () => {
    const h = harness()
    const id = await install(h)
    requireSuccess(await h.manager.settings.revokePermissions(id))
    const review = h.manager.settings.entries.value[0].review
    if (!review) throw new Error('Expected permission review')
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    h.fixture.beforeWrite(async () => {
      entered.resolve(undefined)
      await release.promise
    })
    const approval = review.approve()
    await entered.promise
    const disabling = h.manager.settings.setEnabled(id, false)
    release.resolve(undefined)
    expect(await approval).toBeInstanceOf(Error)
    requireSuccess(await disabling)
    expect(h.runtimes.size).toBe(0)
    expect(h.manager.settings.entries.value[0].installation.enabled).toBe(false)
  })

  it('revokes another window before it restores changed grants', async () => {
    const first = harness()
    const id = await install(first)
    const otherStorage = createFilePluginStorage(
      first.fixture.operations,
      '/user/personal-plugins.toml',
      first.fixture.snapshotPath
    )
    const second = harness({ ...first.fixture, storage: otherStorage })
    requireSuccess(await second.manager.restore())
    const previous = second.runtimes.get(id)!
    requireSuccess(await first.manager.settings.revokePermissions(id))
    await vi.waitFor(() =>
      expect(firstCommand(previous)()).toBeInstanceOf(Error)
    )
    await second.manager.settled()
    expect(second.runtimes.has(id)).toBe(false)
    expect(second.manager.settings.entries.value[0].grants).toEqual([])
  })

  it('does not activate a source read that finishes after disable', async () => {
    const h = harness()
    const id = await install(h)
    await h.manager.dispose()
    const read = Promise.withResolvers<string>()
    const publish = vi.fn(
      async (_id: string, _runtime: PluginRuntime | undefined) => undefined
    )
    const manager = createPluginInstallations({
      storage: { ...h.fixture.storage, readSnapshot: () => read.promise },
      publish,
      notify: () => {},
    })
    managers.push(manager)
    const restoring = manager.restore()
    await vi.waitFor(() =>
      expect(manager.settings.entries.value).toHaveLength(1)
    )
    const disabling = manager.settings.setEnabled(id, false)
    read.resolve(helloPlugin('Late'))
    await Promise.all([restoring, disabling])
    expect(publish.mock.calls.every((call) => call[1] === undefined)).toBe(true)
  })
})
