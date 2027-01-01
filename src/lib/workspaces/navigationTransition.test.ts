import { afterEach, expect, it, vi } from 'vitest'
import { navigateWithTransition } from '@src/lib/workspaces/navigationTransition'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { openNewTab } from '@src/lib/workspaces/tabTransition'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function snapshot() {
  const skipTransition = vi.fn()
  const stop = vi.fn()
  vi.stubGlobal('document', {
    documentElement: { hasAttribute: () => false },
    startViewTransition({ update }: { update: () => Promise<void> }) {
      return {
        ready: Promise.resolve(),
        updateCallbackDone: update(),
        skipTransition,
      }
    },
  })
  return { skipTransition, stop }
}

it('drops a delayed independent file tab after a newer visit', async () => {
  vi.useFakeTimers()
  snapshot()
  vi.stubGlobal('CSS', { supports: () => true })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/home', 'home')
  const navigate = vi.fn()
  const opening = openNewTab(tabs, navigate, '/local/part?file=part.kcl', {
    newWorkspaceTab: 'independent',
  })
  tabs.beginVisit()
  await vi.advanceTimersByTimeAsync(150)
  await opening
  expect(navigate).not.toHaveBeenCalled()
  tabs.dispose()
})

it('releases a slow snapshot but waits for navigation to finish', async () => {
  vi.useFakeTimers()
  const { skipTransition, stop } = snapshot()
  const navigation = Promise.withResolvers<undefined>()
  const done = vi.fn()
  const result = navigateWithTransition(
    'tab-next',
    () => navigation.promise,
    () => stop
  ).then(done)
  await vi.advanceTimersByTimeAsync(150)
  expect(skipTransition).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
  navigation.resolve(undefined)
  await result
  expect(done).toHaveBeenCalledOnce()
})

it('releases the arrival listener and propagates a rejected navigation', async () => {
  const { skipTransition, stop } = snapshot()
  const error = new Error('Navigation failed')
  await expect(
    navigateWithTransition(
      'new-chat',
      () => Promise.reject(error),
      () => stop
    )
  ).rejects.toBe(error)
  expect(skipTransition).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
})
