import { Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { commandLauncherService } from '@src/lib/commands/launcher'
import {
  composerLauncher,
  composerLauncherService,
  createComposerSessions,
  homeComposerHandoff,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'

afterEach(() => vi.unstubAllGlobals())

it('focuses the remaining composer after a second Area is removed', async () => {
  await using registry = new Registry()
  await registry.configure([composerLauncher])
  const launcher = registry.required(composerLauncherService)
  const shortcut = registry.required(commandLauncherService)
  const first = vi.fn(() => true)
  const removeFirst = launcher.attach(first)
  const removeSecond = launcher.attach(() => true)
  removeSecond()
  expect(shortcut.open()).toBe(true)
  expect(first).toHaveBeenCalledOnce()
  removeFirst()
  expect(shortcut.open()).toBe(false)
})

it('skips a mounted composer that cannot take focus', async () => {
  await using registry = new Registry()
  await registry.configure([composerLauncher])
  const launcher = registry.required(composerLauncherService)
  const first = vi.fn(() => true)
  launcher.attach(first)
  launcher.attach(() => false)
  expect(registry.required(commandLauncherService).open()).toBe(true)
  expect(first).toHaveBeenCalledOnce()
})

it('shares one project creation per Home draft across chat and STEP conversion', async () => {
  await using registry = new Registry()
  await registry.configure([homeComposerHandoff])
  const sessions = registry.required(homeComposerPrompts)
  const first = sessions.homeChat.peek().revision
  const finishFirst = sessions.beginProjectCreation(first)
  expect(finishFirst).toBeDefined()
  expect(sessions.beginProjectCreation(first)).toBeUndefined()

  sessions.startHomeChat()
  const next = sessions.homeChat.peek().revision
  const finishNext = sessions.beginProjectCreation(next)
  expect(finishNext).toBeDefined()
  finishFirst?.()
  expect(sessions.isCreatingProject(next)).toBe(true)
  expect(sessions.beginProjectCreation(first)).toBeUndefined()
  finishNext?.()
  expect(sessions.isCreatingProject(next)).toBe(false)
})

it('leaves the shared Home draft and microphone alone until the last copy closes', () => {
  const sessions = createComposerSessions()
  const discard = vi.fn()
  const first = sessions.attachHome('home', discard)
  const second = sessions.attachHome('home', discard)
  second()
  expect(sessions.activeKey.peek()).toBe('home')
  expect(discard).not.toHaveBeenCalled()
  first()
  expect(sessions.activeKey.peek()).toBeUndefined()
  expect(discard).toHaveBeenCalledOnce()
})

it('offers one intro in the first Electron window across mounts and renderer reloads', async () => {
  const sessionStorage = new Map<string, string>()
  vi.stubGlobal('electron', { isFirstWindow: true })
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => sessionStorage.get(key),
    setItem: (key: string, value: string) => sessionStorage.set(key, value),
  })
  await using first = new Registry()
  await first.configure([composerLauncher])
  const launcher = first.required(composerLauncherService)
  expect(launcher.takeIntro()).toBe(true)
  expect(launcher.takeIntro()).toBe(false)

  await using reload = new Registry()
  await reload.configure([composerLauncher])
  expect(reload.required(composerLauncherService).takeIntro()).toBe(false)

  sessionStorage.clear()
  vi.stubGlobal('electron', { isFirstWindow: false })
  await using second = new Registry()
  await second.configure([composerLauncher])
  expect(second.required(composerLauncherService).takeIntro()).toBe(false)
})
