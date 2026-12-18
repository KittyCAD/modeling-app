import { useLayoutEffect, useRef } from 'react'
import type { Registry } from 'plankton'
import { useApp } from '@src/lib/boot'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { reportRejection } from '@src/lib/trap'

export const homeSlideDuration = 320
type Scene = 'welcome' | 'chat'

interface Departure {
  to: Scene
  arrived?: (ready: boolean) => void
  top: number
  welcome?: {
    content: HTMLElement
    top: number
    width: number
    opacity: number
  }
}

// Home and its project preview mount in different Area portals. Carry only
// the prompt position and static greeting across the navigation.
const departures = new WeakMap<Registry | HTMLElement, Departure>()

export function prepareHomeChatTransition(
  owner: Registry | HTMLElement,
  to: Scene
) {
  departures.get(owner)?.arrived?.(false)
  departures.delete(owner)
  const area =
    owner instanceof HTMLElement
      ? owner
      : document.querySelector<HTMLElement>(
          `[data-zookeeper-home="${to === 'chat' ? 'welcome' : 'chat'}"]`
        )
  const prompt = area?.querySelector('[data-zookeeper-prompt]')
  if (
    !area ||
    !prompt?.getClientRects().length ||
    area.closest('[data-reduce-motion]') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return

  const departure: Departure = { to, top: prompt.getBoundingClientRect().top }
  const greeting = area.querySelector<HTMLElement>('[data-zookeeper-welcome]')
  if (greeting && getComputedStyle(greeting).visibility === 'visible') {
    const { top, width } = greeting.getBoundingClientRect()
    const opacity = greeting.parentElement
      ? Number(getComputedStyle(greeting.parentElement).opacity)
      : 1
    const content = greeting.cloneNode(true)
    if (content instanceof HTMLElement) {
      // A short pane may only show the top of the scrollable welcome.
      content.style.maxHeight = `${Math.max(0, departure.top - top)}px`
      content.style.overflow = 'clip'
      content.inert = true
      content.removeAttribute('data-testid')
      departure.welcome = { content, top, width, opacity }
    }
  }
  departures.set(owner, departure)
  // A failed or slow navigation must not animate a later, unrelated mount.
  setTimeout(() => {
    if (departures.get(owner) === departure) departures.delete(owner)
  }, 1000)
  return departure
}

// Home releases the project before its own Area mounts. Hold the previous
// frame across that gap and fade only the outgoing thread.
export async function returnToHomeChat(
  registry: Registry,
  navigate: () => void | Promise<void>
) {
  const departure = prepareHomeChatTransition(registry, 'welcome')
  if (
    !departure ||
    !document.startViewTransition ||
    !CSS.supports('selector(:active-view-transition-type(new-chat))')
  )
    return navigate()

  const ready = Promise.withResolvers<boolean>()
  departure.arrived = ready.resolve
  let navigation: Promise<void> | undefined
  const transition = document.startViewTransition({
    types: ['new-chat'],
    async update() {
      const timeout = setTimeout(() => ready.resolve(false), 150)
      try {
        navigation = Promise.resolve().then(navigate)
        void navigation.catch(() => ready.resolve(false))
        if (!(await ready.promise)) transition.skipTransition()
      } finally {
        clearTimeout(timeout)
      }
    },
  })
  // Skipping a slow snapshot rejects ready even when navigation succeeds.
  void transition.ready.catch((error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError'))
      reportRejection(error)
  })
  await transition.updateCallbackDone
  return navigation
}

export function useHomeChatTransition(scene: Scene | undefined) {
  const { registry } = useApp()
  const reduced = useReducedMotion()
  const area = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = area.current
    if (!scene || !root) return
    const owner = root.hasAttribute('data-zookeeper-home') ? registry : root
    const departure = departures.get(owner)
    if (!departure || departure.to !== scene) return
    if (reduced) {
      departure.arrived?.(false)
      departures.delete(owner)
      return
    }

    let cancelled = false
    const animations: Animation[] = []
    // Measure after the parent has attached the Area, before the first paint.
    queueMicrotask(() => {
      if (cancelled || departures.get(owner) !== departure) return
      departures.delete(owner)
      const prompt = root.querySelector('[data-zookeeper-prompt]')
      const column = root.querySelector('[data-zookeeper-column]')
      if (!column?.animate || !prompt?.getClientRects().length) {
        departure.arrived?.(false)
        return
      }
      departure.arrived?.(true)

      const delta = departure.top - prompt.getBoundingClientRect().top
      const slide = { duration: homeSlideDuration, easing: 'ease-in-out' }
      if (delta)
        animations.push(
          column.animate(
            [{ transform: `translateY(${delta}px)` }, { transform: 'none' }],
            slide
          )
        )
      if (scene === 'welcome') {
        const greeting = root.querySelector('[data-zookeeper-welcome]')
        if (greeting)
          animations.push(
            greeting.animate(
              [
                { opacity: 0, transform: 'translateY(-24px)' },
                { opacity: 1, transform: 'none' },
              ],
              {
                delay: 80,
                duration: 220,
                easing: slide.easing,
                fill: 'backwards',
              }
            )
          )
        return
      }

      const { welcome } = departure
      if (welcome) {
        const { content, top, width, opacity } = welcome
        Object.assign(content.style, {
          position: 'absolute',
          top: `${top - root.getBoundingClientRect().top}px`,
          left: '50%',
          translate: '-50% 0',
          transformOrigin: 'top center',
          width: `${width}px`,
          scale: String(
            Math.min(1, Math.max(0, root.clientWidth - 24) / width)
          ),
          pointerEvents: 'none',
        })
        root.appendChild(content)
        const exit = content.animate(
          [
            { opacity, transform: 'none' },
            { opacity: 0, transform: 'translateY(-24px)' },
          ],
          { duration: 150, easing: slide.easing, fill: 'forwards' }
        )
        exit.onfinish = exit.oncancel = () => content.remove()
        animations.push(exit)
      }

      // Reveal the thread above the moving field without changing scrollTop.
      const thread = root.querySelector('[data-zookeeper-thread]')
      if (thread) {
        const rise = Math.min(64, root.clientHeight * 0.1)
        animations.push(
          thread.animate(
            [
              {
                opacity: 0,
                transform: `translateY(${rise}px)`,
                clipPath: `inset(0 0 ${Math.max(0, rise - delta)}px)`,
              },
              { opacity: 1, transform: 'none', clipPath: 'inset(0)' },
            ],
            slide
          )
        )
      }
    })
    return () => {
      cancelled = true
      for (const animation of animations) animation.cancel()
      departure.welcome?.content.remove()
    }
  }, [registry, scene, reduced])

  return area
}
