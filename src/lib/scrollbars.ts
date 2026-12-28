/** Capture non-bubbling scroll events, including those in portaled menus. */
export function installScrollbars() {
  const hideTimers = new Map<HTMLElement, number>()
  const forced = window.matchMedia('(forced-colors: active)')

  function reveal({ target }: Event) {
    const element = target === document ? document.scrollingElement : target
    if (!(element instanceof HTMLElement) || forced.matches) return
    window.clearTimeout(hideTimers.get(element))
    element.toggleAttribute('data-scrolling', true)
    // zds-performance-exception: feedback-lifetime -- Keep the thumb visible briefly after the last scroll event.
    const timer = window.setTimeout(() => {
      hideTimers.delete(element)
      element.removeAttribute('data-scrolling')
    }, 650)
    hideTimers.set(element, timer)
  }

  document.addEventListener('scroll', reveal, true)
  return () => {
    document.removeEventListener('scroll', reveal, true)
    for (const [element, timer] of hideTimers) {
      window.clearTimeout(timer)
      element.removeAttribute('data-scrolling')
    }
    hideTimers.clear()
  }
}
