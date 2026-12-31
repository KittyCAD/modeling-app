import { posix } from '@chainner/node-path'
import { type ReadonlySignal, signal } from '@preact/signals-core'
import { factory, provide, Registry, slot } from 'plankton'
import { afterEach, assert, expect, it, onTestFinished, vi } from 'vitest'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noop from '@src/lib/fs-zds/noopfs'
import type { KeeperProfile } from '@src/lib/playground/keeperAppearance'
import { keeperProfile } from '@src/lib/playground/registry/keeperProfile'
import { createFileOperationsExtension } from '@src/registry/extensions/fileOperations'

const environment = vi.hoisted(() => ({
  name: 'zoo.dev',
  listeners: new Set<() => void>(),
}))
vi.mock('@src/env', () => ({
  default: () => ({}),
  getEnvironmentNameFromEnv: () => environment.name,
  onEnvironmentDomainChange: (listener: () => void) => {
    environment.listeners.add(listener)
    return () => environment.listeners.delete(listener)
  },
}))
vi.mock('@src/lib/desktop', () => ({
  getAppSettingsFilePath: async () => '/user/settings.toml',
}))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('@chainner/node-path')).posix,
}))

afterEach(() => {
  environment.name = 'zoo.dev'
  vi.restoreAllMocks()
})

const file = '/user/resources/playground/zoo.dev/alex/keeper.json'

async function setup(
  disk = createMemoryFileSystem({ ...noop.impl, ...posix })
) {
  await disk.mkdir('/user', { recursive: true })
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const files = slot([createFileOperationsExtension(disk)])
  const user = signal({ id: 'alex', name: 'Alex' })
  const isLoggedIn = signal(true)
  const profiles: ReadonlySignal<KeeperProfile | undefined>[] = []
  function hub() {
    return factory({
      dependencies: { profile: keeperProfile },
      create({ profile }) {
        profiles.push(profile)
        return {}
      },
    })
  }
  await registry.configure([
    hub(),
    hub(),
    files,
    provide(authService, {
      user,
      isLoggedIn,
    } as unknown as AuthRegistryService),
  ])
  const [lake, factoryHub] = profiles
  assert(lake.value)
  return {
    disk,
    registry,
    files,
    user,
    isLoggedIn,
    lake,
    factoryHub,
    alex: lake.value,
  }
}

it('shares hair across hubs, restores it after reload and keeps the per-account profile separate from uniforms', async () => {
  const { disk, alex, lake, factoryHub, user, isLoggedIn, registry, files } =
    await setup()
  expect(factoryHub.value).toBe(alex)
  await Promise.all([
    alex.update({ hairStyle: 'bob' }),
    alex.update({ hairColor: '#2277dd' }),
  ])
  const saved = { hairStyle: 'bob', hairColor: '#2277dd' }
  expect(factoryHub.value?.appearance.value).toEqual(saved)
  expect(JSON.parse(disk.peekText(file)!)).toEqual(saved)
  user.value = { id: 'alex', name: 'Renamed' }
  expect(lake.value).toBe(alex)
  user.value = { id: 'sam', name: 'Sam' }
  expect(lake.value?.appearance.value).toEqual({})
  await expect(alex.update({ hairColor: null })).rejects.toThrow(
    /profile has changed/
  )
  await lake.value?.update({ hairColor: '#aabbcc' })
  expect(JSON.parse(disk.peekText(file)!)).toEqual(saved)
  user.value = { id: 'alex', name: 'Alex' }
  environment.name = 'dev.zoo.dev'
  for (const update of environment.listeners) update()
  expect(lake.value?.appearance.value).toEqual({})
  await lake.value?.update({ hairStyle: 'ponytail' })
  environment.name = 'zoo.dev'
  for (const update of environment.listeners) update()
  await vi.waitFor(() => expect(lake.value?.appearance.value).toEqual(saved))
  isLoggedIn.value = false
  expect(lake.value).toBeUndefined()
  isLoggedIn.value = true
  await registry.replace(files, [])
  expect(lake.value).toBeUndefined()
  await registry.dispose()
  expect(environment.listeners.size).toBe(0)
  const next = await setup(disk)
  await vi.waitFor(() => expect(next.alex.appearance.value).toEqual(saved))
  await next.alex.update({ hairStyle: null, hairColor: null })
  expect(next.factoryHub.value?.appearance.value).toEqual({})
  expect(disk.peekText(file)).toBe('{}')
})

it('keeps a pending write bound to its owner and cancels later edits on sign-out', async () => {
  const { disk, alex, lake, isLoggedIn } = await setup()
  const started = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<undefined>()
  const original = disk.writeFile
  vi.spyOn(disk, 'writeFile').mockImplementationOnce(async (...args) => {
    started.resolve(undefined)
    await finish.promise
    return original(...args)
  })
  const first = alex.update({ hairStyle: 'bob' })
  const queued = alex.update({ hairStyle: 'ponytail' })
  await started.promise
  isLoggedIn.value = false
  finish.resolve(undefined)
  await expect(first).rejects.toThrow(/profile has changed/)
  await expect(queued).rejects.toThrow(/profile has changed/)
  expect(lake.value).toBeUndefined()
  expect(alex.appearance.value).toEqual({})
  expect(JSON.parse(disk.peekText(file)!)).toEqual({ hairStyle: 'bob' })
})

it('refuses to overwrite unreadable settings or pass local job gear through a profile edit', async () => {
  const { disk, alex } = await setup()
  const edit = { hairStyle: 'bob', outfit: 'workwear' } as const
  await expect(alex.update(edit)).rejects.toThrow(/Invalid/)
  expect(disk.peekText(file)).toBeUndefined()
  await alex.update({ hairStyle: 'bob' })
  await disk.writeFile(file, new TextEncoder().encode('{'))
  await expect(alex.update({ hairColor: '#ffaacc' })).rejects.toThrow(/read/)
  expect(alex.appearance.value).toEqual({ hairStyle: 'bob' })
  expect(disk.peekText(file)).toBe('{')
})

it('captures the requested color and releases the last profile when Play closes', async () => {
  const { alex, lake, disk, registry } = await setup()
  const patch = { hairColor: '#123456' }
  const updating = alex.update(patch)
  patch.hairColor = '#ffffff'
  await updating
  await registry.dispose()
  expect(lake.value).toBeUndefined()
  await expect(alex.update(patch)).rejects.toThrow(/profile has changed/)
  expect(JSON.parse(disk.peekText(file)!)).toEqual({ hairColor: '#123456' })
})

it('refreshes an already open second window after a successful change', async () => {
  const first = await setup()
  await first.alex.update({ hairStyle: 'bob' })
  const second = await setup(first.disk)
  await vi.waitFor(() =>
    expect(second.alex.appearance.value).toEqual({ hairStyle: 'bob' })
  )
  await second.alex.update({ hairColor: '#2277dd' })
  await vi.waitFor(() =>
    expect(first.alex.appearance.value).toEqual({
      hairStyle: 'bob',
      hairColor: '#2277dd',
    })
  )
})
