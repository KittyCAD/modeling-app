import { posix } from '@chainner/node-path'
import { signal } from '@preact/signals-core'
import { provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noop from '@src/lib/fs-zds/noopfs'
import { createFileOperationsExtension } from '@src/registry/extensions/fileOperations'
import announcements from '@src/lib/announcements/registry'
import { announcementDismissals } from '@src/lib/announcements/registry/contract'
import {
  createDismissals,
  dismissalMarker,
} from '@src/lib/announcements/dismissals'

function marker(id: string) {
  const parsed = dismissalMarker(id)
  if (parsed instanceof Error) throw parsed
  return parsed
}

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
  localStorage.clear()
  sessionStorage.clear()
  environment.name = 'zoo.dev'
  vi.restoreAllMocks()
})

it('keeps markers across reloads and scopes them to the current account, environment and file provider', async () => {
  const disk = createMemoryFileSystem({ ...noop.impl, ...posix })
  await disk.mkdir('/user', { recursive: true })
  const registry = new Registry()
  const files = slot([], 'files')
  const user = signal({ id: 'alex', name: 'Alex' })
  const isLoggedIn = signal(true)
  const key = 'zoo.popup.dismissed.alex.old'
  localStorage.setItem(key, 'true')
  try {
    await registry.configure([
      announcements,
      files,
      provide(authService, {
        user,
        isLoggedIn,
      } as unknown as AuthRegistryService),
    ])
    const current = registry.required(announcementDismissals)
    expect(current.value).toBeUndefined()
    await registry.replace(files, [createFileOperationsExtension(disk)])
    user.value = { id: '../alex', name: 'Alex' }
    expect(current.value).toBeUndefined()
    user.value = { id: 'alex', name: 'Alex' }
    environment.name = '..'
    for (const update of environment.listeners) update()
    expect(current.value).toBeUndefined()
    environment.name = 'zoo.dev'
    for (const update of environment.listeners) update()
    const alex = current.value
    if (!alex) throw new Error('No active collection')
    expect(await alex.shouldShow(marker('old'))).toBe(false)
    expect(
      disk.peekText('/user/resources/announcements/zoo.dev/alex/old.dismissed')
    ).toBe('true')
    expect(localStorage.getItem(key)).toBeNull()
    expect(await alex.shouldShow(marker('launch'))).toBe(true)
    await alex.dismiss(marker('launch'))
    user.value = { ...user.value, name: 'Updated' }
    expect(current.value).toBe(alex)
    user.value = { id: 'sam', name: 'Sam' }
    expect(await current.value?.shouldShow(marker('launch'))).toBe(true)
    user.value = { id: 'alex', name: 'Alex' }
    environment.name = 'dev.zoo.dev'
    for (const update of environment.listeners) update()
    expect(await current.value?.shouldShow(marker('launch'))).toBe(true)
    isLoggedIn.value = false
    expect(current.value).toBeUndefined()
    environment.name = 'zoo.dev'
    for (const update of environment.listeners) update()
    isLoggedIn.value = true
    await registry.replace(files, [])
    expect(current.value).toBeUndefined()
    await registry.replace(files, [createFileOperationsExtension(disk)])
    expect(await current.value?.shouldShow(marker('launch'))).toBe(false)
    expect(await current.value?.shouldShow(marker('old'))).toBe(false)
    expect(await current.value?.shouldShow(marker('next'))).toBe(true)
  } finally {
    await registry.dispose()
  }
  expect(environment.listeners.size).toBe(0)
})

it('keeps another window’s dismissal while an older read finishes', async () => {
  const pending = Promise.withResolvers<string | undefined>()
  const collection = {
    accountId: 'alex',
    environment: 'zoo.dev',
    directory: { read: () => pending.promise, create: async () => true },
  }
  const first = createDismissals(collection)
  const second = createDismissals(collection)
  const stopFirst = first.start()
  const stopSecond = second.start()
  try {
    const show = second.shouldShow(marker('release'))
    await first.dismiss(marker('release'))
    await vi.waitFor(() => expect(second.dismissed('release')).toBe(true))
    pending.resolve(undefined)
    expect(await show).toBe(false)
  } finally {
    stopFirst?.()
    stopSecond?.()
  }
})

it('retains a released dismissal if the marker cannot be written', async () => {
  const legacy = 'zoo.popup.dismissed.alex.release'
  localStorage.setItem(legacy, 'true')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const collection = {
    accountId: 'alex',
    environment: 'zoo.dev',
    directory: {
      read: async () => undefined,
      create: async () => Promise.reject(new Error('Storage full')),
    },
  }
  const dismissals = createDismissals(collection)
  expect(await dismissals.shouldShow(marker('release'))).toBe(false)
  expect(warn).toHaveBeenCalledOnce()
  expect(localStorage.getItem(legacy)).toBe('true')
  await dismissals.dismiss(marker('next'))
  expect(await dismissals.shouldShow(marker('next'))).toBe(false)
  const create = vi.fn(async () => true)
  const reloaded = createDismissals({
    ...collection,
    directory: { ...collection.directory, create },
  })
  expect(await reloaded.shouldShow(marker('release'))).toBe(false)
  expect(create).toHaveBeenCalledWith(marker('release').name, 'true')
  expect(localStorage.getItem(legacy)).toBeNull()
  const development = createDismissals({
    ...collection,
    environment: 'dev.zoo.dev',
  })
  expect(await development.shouldShow(marker('release'))).toBe(true)
  expect(await reloaded.shouldShow(marker('other'))).toBe(true)
  expect(await reloaded.shouldShow(marker('next'))).toBe(false)
  expect(create).toHaveBeenCalledWith(marker('next').name, 'true')
  expect(sessionStorage.getItem(reloaded.key + marker('next').name)).toBeNull()
})

it('hides a dismissed popup after reload while both writes are pending', async () => {
  const retry = Promise.withResolvers<boolean>()
  const pending = Promise.withResolvers<boolean>()
  const notice = marker('immediate')
  const read = async () => undefined
  const collection = { accountId: 'alex', environment: 'zoo.dev' }
  const first = createDismissals({
    ...collection,
    directory: { read, create: () => pending.promise },
  })
  const save = first.dismiss(notice)
  try {
    expect(first.dismissed(notice.id)).toBe(true)
    const create = vi.fn(() => retry.promise)
    const reload = { ...collection, directory: { read, create } }
    expect(
      await createDismissals({ ...reload, accountId: 'sam' }).shouldShow(notice)
    ).toBe(true)
    expect(
      await createDismissals({
        ...reload,
        environment: 'dev.zoo.dev',
      }).shouldShow(notice)
    ).toBe(true)
    const reloaded = createDismissals(reload)
    expect(await reloaded.shouldShow(marker('next'))).toBe(true)
    expect(create).not.toHaveBeenCalled()
    expect(
      await Promise.race([
        reloaded.shouldShow(notice),
        Promise.resolve('pending'),
      ])
    ).toBe(false)
    expect(create).toHaveBeenCalledExactlyOnceWith(notice.name, 'true')
    expect(sessionStorage.getItem(first.key + notice.name)).toBe('true')
    retry.resolve(true)
    await retry.promise
    expect(sessionStorage.getItem(first.key + notice.name)).toBeNull()
  } finally {
    pending.resolve(false)
    await save
  }
})
