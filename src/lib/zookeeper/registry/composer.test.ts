import { Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import { commandLauncherService } from '@src/lib/commands/launcher'
import {
  composerLauncher,
  composerLauncherService,
  createComposerSessions,
} from '@src/lib/zookeeper/registry/composer'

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
