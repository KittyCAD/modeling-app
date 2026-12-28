/** Capture non-bubbling scroll events, including those in portaled menus. */
export function installScrollbars() {
  const fades = new WeakMap<HTMLElement, Animation>()
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const forced = window.matchMedia('(forced-colors: active)')

  function reveal({ target }: Event) {
    const element = target === document ? document.scrollingElement : target
    if (!(element instanceof HTMLElement) || forced.matches) return
    const fade = fades.get(element)
    if (fade?.playState === 'running') {
      fade.currentTime = 0
      return
    }
    const instant =
      reduced.matches ||
      document.documentElement.hasAttribute('data-reduce-motion')
    const animation = element.animate(
      [
        { scrollbarColor: 'var(--scrollbar-thumb) transparent' },
        { scrollbarColor: 'transparent transparent' },
      ],
      {
        delay: 650,
        duration: instant ? 0 : 300,
        fill: 'backwards',
        easing: 'ease-out',
      }
    )
    fades.set(element, animation)
  }

  document.addEventListener('scroll', reveal, true)
  return () => document.removeEventListener('scroll', reveal, true)
}
