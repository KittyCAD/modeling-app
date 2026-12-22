import { selectionEntry } from '@src/lib/navigation/selection'
import { routerService } from '@src/lib/navigation/registry/contract'
import { Registry } from 'plankton'
import type { Entry } from '@src/lib/navigation/entry'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import routerRegistryItem from '@src/lib/navigation/registry'
import { createNavigationService } from '@src/lib/navigation/registry/service'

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

    expect(selectionEntry(router.selection.peek())).toMatchObject({
      pathname: '/',
    })
    expect(router.isReady.value).toBe(false)

    void router.navigate('/home?from=fallback#top')

    expect(selectionEntry(router.selection.peek())).toMatchObject({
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
    expect(selectionEntry(router.selection.peek())).toMatchObject({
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

    router.commit(location)
    const disposeNavigate = router.connect(navigate)

    expect(selectionEntry(router.selection.peek())).toEqual(location)
    expect(router.isReady.value).toBe(true)

    void router.navigate('/home')
    void router.navigate(-1)

    expect(navigate).toHaveBeenCalledWith('/home', undefined)
    expect(navigate).toHaveBeenCalledWith(-1)

    disposeNavigate()

    expect(router.isReady.value).toBe(false)
    void router.navigate('/fallback-again')
    expect(selectionEntry(router.selection.peek()).pathname).toBe(
      '/fallback-again'
    )
  })

  it('does not reset a newer navigate function from an older cleanup', () => {
    const router = createNavigationService()
    const firstNavigate = vi.fn()
    const secondNavigate = vi.fn()

    const disposeFirstNavigate = router.connect(firstNavigate)
    const disposeSecondNavigate = router.connect(secondNavigate)

    disposeFirstNavigate()
    void router.navigate('/home')

    expect(firstNavigate).not.toHaveBeenCalled()
    expect(secondNavigate).toHaveBeenCalledWith('/home', undefined)
    expect(router.isReady.value).toBe(true)

    disposeSecondNavigate()

    expect(router.isReady.value).toBe(false)
    void router.navigate('/after-dispose')
    expect(selectionEntry(router.selection.peek()).pathname).toBe(
      '/after-dispose'
    )
  })
})
