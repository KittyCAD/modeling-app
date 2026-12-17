import { useCallback, useLayoutEffect, useRef } from 'react'

const duration = 160
const easing = 'ease-in-out'

function allowsMotion(scroll: HTMLElement) {
  return (
    !scroll.closest('[data-reduce-motion]') &&
    window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
  )
}

export function animateNewTurn(scroll: HTMLElement, first: boolean) {
  if (!allowsMotion(scroll)) return
  const turn = scroll.lastElementChild
  const request = turn?.querySelector<HTMLElement>('[data-zookeeper-request]')
  const author = turn?.querySelector<HTMLElement>('[data-zookeeper-author]')
  const reply = turn?.querySelector<HTMLElement>('[data-zookeeper-reply]')
  if (!request?.animate || !author || !reply) return

  // Later turns already move upward with the rest of the conversation.
  const rise = first
    ? scroll.getBoundingClientRect().bottom -
      request.getBoundingClientRect().top
    : 12
  request.animate(
    [
      { opacity: 0, transform: `translateY(${rise}px)` },
      { opacity: 1, transform: 'translateY(0)' },
    ],
    { duration: 180, easing }
  )
  author.animate([{ opacity: 0 }, { opacity: 1 }], {
    delay: 90,
    duration: 90,
    easing,
    fill: 'backwards',
  })
  author.firstElementChild?.animate(
    [{ transform: 'scale(0.45)' }, { transform: 'scale(1)' }],
    { delay: 90, duration: 125, easing, fill: 'backwards' }
  )
  reply.animate([{ opacity: 0 }, { opacity: 1 }], {
    delay: 190,
    duration: 90,
    easing,
    fill: 'backwards',
  })
}

interface ScrollMotion {
  frame: number
  top: number
  target: number
  moves: { start: number; distance: number }[]
}

export function useConversationMotion() {
  const active = useRef<ScrollMotion | null>(null)
  const stop = useCallback(() => {
    if (active.current) cancelAnimationFrame(active.current.frame)
    active.current = null
  }, [])

  useLayoutEffect(() => stop, [stop])

  const follow = useCallback(
    (scroll: HTMLElement) => {
      const start = scroll.scrollTop
      const target = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
      if (target - start <= 1 || !allowsMotion(scroll)) {
        stop()
        scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'auto' })
        return
      }

      // Overlap incoming height changes without restarting an in-flight ease.
      const motion: ScrollMotion = active.current ?? {
        frame: 0,
        top: start,
        target: start,
        moves: [],
      }
      if (motion.target === target) return
      motion.moves.push({
        start: performance.now(),
        distance: target - motion.target,
      })
      motion.target = target
      if (active.current) return
      active.current = motion
      const step = (now: number) => {
        if (Math.abs(scroll.scrollTop - motion.top) > 1) {
          stop()
          return
        }
        let top = motion.target
        motion.moves = motion.moves.filter((move) => {
          const remaining = Math.min(1, 1 - (now - move.start) / duration)
          if (remaining <= 0) return false
          top -= move.distance * remaining * remaining * (3 - 2 * remaining)
          return true
        })
        scroll.scrollTop = top
        motion.top = scroll.scrollTop
        if (motion.moves.length) motion.frame = requestAnimationFrame(step)
        else active.current = null
      }
      motion.frame = requestAnimationFrame(step)
    },
    [stop]
  )

  return { active, follow, stop }
}

export function animateShortThread(scroll: HTMLElement, distance: number) {
  if (!distance || !scroll.animate || !allowsMotion(scroll)) return
  scroll.animate(
    [
      { transform: `translateY(${distance}px)` },
      { transform: 'translateY(0)' },
    ],
    { duration, easing, composite: 'add' }
  )
}
