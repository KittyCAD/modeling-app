import { useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'

const slideDuration = 320
type Scene = 'welcome' | 'chat'

interface Departure {
  top: number
  welcome?: {
    content: HTMLElement
    top: number
    width: number
    opacity: number
  }
}

const departures = new WeakMap<HTMLElement, Departure>()

export function prepareChatTransition(area: HTMLElement) {
  departures.delete(area)
  const prompt = area.querySelector('[data-zookeeper-prompt]')
  if (
    !prompt?.getClientRects().length ||
    area.closest('[data-reduce-motion]') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return

  const departure: Departure = { top: prompt.getBoundingClientRect().top }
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
  departures.set(area, departure)
}

export function useChatTransition(scene: Scene | undefined) {
  const reduced = useReducedMotion()
  const area = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = area.current
    if (scene !== 'chat' || !root) return
    const departure = departures.get(root)
    if (!departure) return
    if (reduced) {
      departures.delete(root)
      return
    }

    let cancelled = false
    const animations: Animation[] = []
    // Measure after the parent has attached the Area, before the first paint.
    queueMicrotask(() => {
      if (cancelled || departures.get(root) !== departure) return
      departures.delete(root)
      const prompt = root.querySelector('[data-zookeeper-prompt]')
      const column = root.querySelector('[data-zookeeper-column]')
      if (!column?.animate || !prompt?.getClientRects().length) {
        return
      }

      const delta = departure.top - prompt.getBoundingClientRect().top
      const slide = { duration: slideDuration, easing: 'ease-in-out' }
      if (delta)
        animations.push(
          column.animate(
            [{ transform: `translateY(${delta}px)` }, { transform: 'none' }],
            slide
          )
        )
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
  }, [scene, reduced])

  return area
}
