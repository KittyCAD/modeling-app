import { routerService } from '@src/registry/contracts/router'
import { Registry } from 'plankton'
import type { Entry } from '@src/lib/navigation/entry'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import routerRegistryItem, { createRouterRegistryService } from '.'

const testLocation = (pathname: string): Entry => ({
  pathname,
  search: '',
  hash: '',
  state: null,
  key: pathname,
})

describe('router extension', () => {
  let registry: Registry | undefined

  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })
  afterEach(async () => {
    await registry?.dispose()
    registry = undefined
    window.history.replaceState(null, '', '/')
  })
  it('keeps unmounted navigation isolated from the browser', async () => {
    window.history.replaceState(
      { usr: { from: 'browser' }, key: 'browser-key' },
      '',
      '/browser?tab=unit#anchor'
    )

    registry = new Registry()
    await registry.configure([routerRegistryItem])
    const router = registry.required(routerService)
    const location = testLocation('/settings')
    const navigate = vi.fn()

    expect(router.location.value).toMatchObject({
      pathname: '/',
    })
    expect(router.getLocation()).toBe(router.location.value)
    expect(router.isReady.value).toBe(false)

    void router.navigate('/home?from=fallback#top')

    expect(router.location.value).toMatchObject({
      pathname: '/home',
      search: '?from=fallback',
      hash: '#top',
      state: null,
    })

    const state = { source: 'fallback' }
    void router.navigate(
      { pathname: '/replace', search: '?x=1', hash: '#hash' },
      { replace: true, state }
    )

    expect(window.location.pathname).toBe('/browser')
    expect(router.location.value).toMatchObject({
      pathname: '/replace',
      search: '?x=1',
      hash: '#hash',
      state,
    })

    const historyGo = vi
      .spyOn(window.history, 'go')
      .mockImplementation(() => undefined)

    void router.navigate(-1)

    expect(historyGo).not.toHaveBeenCalled()
    historyGo.mockRestore()

    router.setLocation(location)
    const disposeNavigate = router.setNavigate(navigate)

    expect(router.location.value).toBe(location)
    expect(router.isReady.value).toBe(true)

    void router.navigate('/home')
    void router.navigate(-1)

    expect(navigate).toHaveBeenCalledWith('/home', undefined)
    expect(navigate).toHaveBeenCalledWith(-1)

    disposeNavigate()

    expect(router.isReady.value).toBe(false)
    void router.navigate('/fallback-again')
    expect(router.location.value.pathname).toBe('/fallback-again')
  })

  it('does not reset a newer navigate function from an older cleanup', () => {
    const router = createRouterRegistryService()
    const firstNavigate = vi.fn()
    const secondNavigate = vi.fn()

    const disposeFirstNavigate = router.setNavigate(firstNavigate)
    const disposeSecondNavigate = router.setNavigate(secondNavigate)

    disposeFirstNavigate()
    void router.navigate('/home')

    expect(firstNavigate).not.toHaveBeenCalled()
    expect(secondNavigate).toHaveBeenCalledWith('/home', undefined)
    expect(router.isReady.value).toBe(true)

    disposeSecondNavigate()

    expect(router.isReady.value).toBe(false)
    void router.navigate('/after-dispose')
    expect(router.location.value.pathname).toBe('/after-dispose')
  })
})
