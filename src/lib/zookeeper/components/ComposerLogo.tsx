import type { AnimationItem } from 'lottie-web'
import { type RefObject, useEffect, useRef } from 'react'
import styles from './Composer.module.css'

export function ComposerLogo({
  column,
  onSettle,
  onFinish,
}: {
  column: RefObject<HTMLDivElement | null>
  onSettle: () => void
  onFinish: () => void
}) {
  const host = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const container = host.current
    if (!container) return
    let disposed = false
    let player: AnimationItem | undefined
    let settleTimer: number | undefined
    let exit: Animation | undefined
    let entrance: Animation | undefined
    const timeout = window.setTimeout(onFinish, 5000)

    function slide() {
      const content = column.current
      if (!content || !container) return onFinish()
      window.clearTimeout(timeout)
      const height = content.parentElement?.clientHeight ?? 0
      const out = (height + container.getBoundingClientRect().height) / 2
      const into = (height + content.getBoundingClientRect().height) / 2
      if (!height) return onFinish()

      // Split ease-in-out at peak speed. Time each half by distance so the
      // taller welcome crosses the bottom edge at the logo's exit velocity.
      const duration = 680
      const handoff = (duration * out) / (out + into)
      exit = container.animate(
        [
          { transform: 'translateY(0)' },
          { transform: `translateY(-${out}px)` },
        ],
        {
          duration: handoff,
          easing: 'cubic-bezier(0.42, 0, 0.71, 0.5)',
          fill: 'forwards',
        }
      )
      entrance = content.animate(
        [
          { transform: `translateY(${into}px)` },
          { transform: 'translateY(0)' },
        ],
        {
          delay: handoff,
          duration: duration - handoff,
          easing: 'cubic-bezier(0.29, 0.5, 0.58, 1)',
          fill: 'both',
        }
      )
      settleTimer = window.setTimeout(onSettle, duration - 140)
      entrance.onfinish = onFinish
    }

    async function play(element: HTMLSpanElement) {
      const [{ default: lottie }, { default: data }] = await Promise.all([
        import('lottie-web/build/player/lottie_light'),
        import('@src/lib/zookeeper/components/zoo-logo.json'),
      ])
      if (disposed) return
      player = lottie.loadAnimation({
        container: element,
        animationData: structuredClone(data),
        renderer: 'svg',
        rendererSettings: { viewBoxSize: '238 302 969 321' },
        initialSegment: [0, 111],
        autoplay: false,
        loop: false,
      })
      player.addEventListener('complete', slide)
      player.play()
    }
    void play(container).catch(() => {
      if (!disposed) onFinish()
    })
    return () => {
      disposed = true
      window.clearTimeout(timeout)
      window.clearTimeout(settleTimer)
      exit?.cancel()
      entrance?.cancel()
      player?.destroy()
    }
  }, [column, onFinish, onSettle])

  return (
    <span
      className={styles.intro}
      data-testid="composer-intro"
      aria-hidden="true"
    >
      <span ref={host} className={styles.logo} />
    </span>
  )
}
