import { observeViewportDensity } from '@src/lib/kcl/scene/viewport'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.restoreAllMocks())

it('follows successive pixel densities without retaining old or detached listeners', () => {
  const changes: EventTarget[] = []
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const events = new EventTarget()
    changes.push(events)
    return {
      matches: false,
      media: query,
      onchange: null,
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: events.dispatchEvent.bind(events),
    } satisfies MediaQueryList
  })
  const resize = vi.fn()
  const stop = observeViewportDensity(resize)
  try {
    changes[0].dispatchEvent(new Event('change'))
    expect(resize).toHaveBeenCalledOnce()
    changes[0].dispatchEvent(new Event('change'))
    expect(resize).toHaveBeenCalledOnce()
    changes[1].dispatchEvent(new Event('change'))
    expect(resize).toHaveBeenCalledTimes(2)
    stop()
    changes[2].dispatchEvent(new Event('change'))
    expect(resize).toHaveBeenCalledTimes(2)
  } finally {
    stop()
  }
})
